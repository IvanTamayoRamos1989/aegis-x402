import crypto from "node:crypto";
import { exportJWK, importSPKI, type JWK } from "jose";
import { config } from "../config.js";

export function pruneEmptyForA2ACard<T>(value: T): T {
  if (Array.isArray(value)) {
    const cleaned = value
      .map((item) => pruneEmptyForA2ACard(item))
      .filter((item) => item !== undefined && item !== null);
    return (cleaned.length > 0 ? cleaned : undefined) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || v === null || v === "") continue;
      const pruned = pruneEmptyForA2ACard(v);
      if (pruned === undefined) continue;
      if (Array.isArray(pruned) && pruned.length === 0) continue;
      if (typeof pruned === "object" && !Array.isArray(pruned) && Object.keys(pruned as object).length === 0) continue;
      out[k] = pruned;
    }
    return out as T;
  }
  return value;
}

export function canonicalizeJcs(value: unknown): string {
  if (value === null || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("RFC8785_NON_FINITE_NUMBER_FORBIDDEN");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((el) => canonicalizeJcs(el === undefined ? null : el)).join(",")}]`;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sortedKeys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const props = sortedKeys.map((k) => `${JSON.stringify(k)}:${canonicalizeJcs(obj[k])}`);
    return `{${props.join(",")}}`;
  }
  throw new Error(`RFC8785_UNSUPPORTED_TYPE_${typeof value}`);
}

export class AegisCryptoKeyring {
  private es256Private!: crypto.KeyObject;
  private es256Public!: crypto.KeyObject;
  private ed25519Private!: crypto.KeyObject;
  private ed25519Public!: crypto.KeyObject;
  private publicJwk!: JWK;
  private ed25519PublicJwk!: JWK;
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;

    if (config.AEGIS_ES256_PRIVATE_KEY_B64) {
      const pem = Buffer.from(config.AEGIS_ES256_PRIVATE_KEY_B64, "base64").toString("utf8");
      this.es256Private = crypto.createPrivateKey(pem);
      this.es256Public = crypto.createPublicKey(this.es256Private);
    } else {
      const pair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
      this.es256Private = pair.privateKey;
      this.es256Public = pair.publicKey;
    }

    if (config.AEGIS_ED25519_PRIVATE_KEY_B64) {
      const pem = Buffer.from(config.AEGIS_ED25519_PRIVATE_KEY_B64, "base64").toString("utf8");
      this.ed25519Private = crypto.createPrivateKey(pem);
      this.ed25519Public = crypto.createPublicKey(this.ed25519Private);
    } else {
      const pair = crypto.generateKeyPairSync("ed25519");
      this.ed25519Private = pair.privateKey;
      this.ed25519Public = pair.publicKey;
    }

    const spkiPem = this.es256Public.export({ type: "spki", format: "pem" }).toString();
    const joseKey = await importSPKI(spkiPem, "ES256");
    this.publicJwk = await exportJWK(joseKey);
    this.publicJwk.kid = config.AEGIS_ES256_KID;
    this.publicJwk.alg = "ES256";
    this.publicJwk.use = "sig";

    const edSpkiPem = this.ed25519Public.export({ type: "spki", format: "pem" }).toString();
    const joseEdKey = await importSPKI(edSpkiPem, "EdDSA");
    this.ed25519PublicJwk = await exportJWK(joseEdKey);
    this.ed25519PublicJwk.kid = `${config.AEGIS_ES256_KID}-ed25519`;
    this.ed25519PublicJwk.alg = "EdDSA";
    this.ed25519PublicJwk.use = "sig";

    this.initialized = true;
  }

  getJwks(): { keys: JWK[] } {
    return { keys: [this.publicJwk, this.ed25519PublicJwk] };
  }

  signAgentCard(unsignedCard: Record<string, unknown>, publicBaseUrl = config.PUBLIC_BASE_URL): Record<string, unknown> {
    const cleanCard = pruneEmptyForA2ACard({ ...unsignedCard });
    delete cleanCard.signatures;

    const canonicalBytes = Buffer.from(canonicalizeJcs(cleanCard), "utf8");
    const payloadB64Url = canonicalBytes.toString("base64url");

    const protectedHeader = {
      alg: "ES256",
      typ: "JOSE",
      kid: config.AEGIS_ES256_KID,
      jku: `${publicBaseUrl}/.well-known/jwks.json`,
    };
    const protectedB64Url = Buffer.from(JSON.stringify(protectedHeader), "utf8").toString("base64url");
    const signingInput = Buffer.from(`${protectedB64Url}.${payloadB64Url}`, "ascii");

    const signatureBytes = crypto.sign("sha256", signingInput, {
      key: this.es256Private,
      dsaEncoding: "ieee-p1363",
    });

    return {
      ...cleanCard,
      signatures: [
        {
          protected: protectedB64Url,
          signature: signatureBytes.toString("base64url"),
        },
      ],
    };
  }

  signReceiptEd25519(payload: unknown): string {
    const canonical = Buffer.from(canonicalizeJcs(payload), "utf8");
    return crypto.sign(null, canonical, this.ed25519Private).toString("base64url");
  }

  verifyReceiptEd25519(payload: unknown, signatureB64Url: string): boolean {
    const canonical = Buffer.from(canonicalizeJcs(payload), "utf8");
    return crypto.verify(null, canonical, this.ed25519Public, Buffer.from(signatureB64Url, "base64url"));
  }
}

export const keyring = new AegisCryptoKeyring();

export function verifyAgentCardJws(
  card: Record<string, unknown>,
  jwkPublicKey: crypto.JsonWebKey
): { valid: boolean; reason?: string } {
  const sigs = card.signatures as Array<{ protected?: string; signature?: string }> | undefined;
  if (!Array.isArray(sigs) || sigs.length === 0) {
    return { valid: false, reason: "MISSING_SIGNATURES_ARRAY" };
  }
  const first = sigs[0];
  if (!first.protected || !first.signature) {
    return { valid: false, reason: "MALFORMED_SIGNATURE_ENTRY" };
  }

  const copy = { ...card };
  delete copy.signatures;
  const canonicalBytes = Buffer.from(canonicalizeJcs(copy), "utf8");
  const payloadB64Url = canonicalBytes.toString("base64url");
  const signingInput = Buffer.from(`${first.protected}.${payloadB64Url}`, "ascii");

  const pubKey = crypto.createPublicKey({ key: jwkPublicKey, format: "jwk" });
  const isEd = jwkPublicKey.kty === "OKP";
  const ok = isEd
    ? crypto.verify(null, signingInput, pubKey, Buffer.from(first.signature, "base64url"))
    : crypto.verify(
        "sha256",
        signingInput,
        { key: pubKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(first.signature, "base64url")
      );
  return ok ? { valid: true } : { valid: false, reason: "JWS_CRYPTO_MISMATCH" };
}
