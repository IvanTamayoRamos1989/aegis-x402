import dns from "node:dns/promises";
import net from "node:net";
import { config } from "../config.js";
import type { RedisLike } from "../db/runtime.js";
import { AegisHttpError } from "../errors.js";

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === "::1" || norm === "::") return true;
    if (norm.startsWith("fc") || norm.startsWith("fd")) return true;
    if (norm.startsWith("fe80:")) return true;
    if (norm.startsWith("::ffff:")) return isPrivateOrReservedIp(norm.replace("::ffff:", ""));
  }
  return true;
}

export async function assertSafeExternalUrl(rawUrl: string, allowLocalInDev = false): Promise<URL> {
  const parsed = new URL(rawUrl);
  const isLocalHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]";
  const isDevLike = config.NODE_ENV !== "production";

  if (parsed.protocol !== "https:" && !(allowLocalInDev && isDevLike && isLocalHost && parsed.protocol === "http:")) {
    throw new AegisHttpError(403, "SSRF_HTTPS_REQUIRED", `Unsafe URL scheme rejected: ${parsed.protocol}`);
  }
  if (allowLocalInDev && isDevLike && isLocalHost) {
    return parsed;
  }

  if (net.isIP(parsed.hostname)) {
    if (isPrivateOrReservedIp(parsed.hostname)) {
      throw new AegisHttpError(403, `SSRF_BLOCKED_PRIVATE_IP_${parsed.hostname}`);
    }
    return parsed;
  }

  const records = await dns.lookup(parsed.hostname, { all: true });
  if (records.length === 0) throw new AegisHttpError(403, "SSRF_DNS_UNRESOLVED");
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new AegisHttpError(403, `SSRF_BLOCKED_PRIVATE_IP_${rec.address}`);
    }
  }
  return parsed;
}

export async function enforceWalletRateLimit(
  redis: RedisLike,
  actorKey: string,
  estimatedCostMicrosUsd = 0,
  limits?: { maxRpm?: number; hourlySpendCapMicrosUsd?: number }
): Promise<void> {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const hourBucket = Math.floor(Date.now() / 3_600_000);

  const reqKey = `rl:req:${actorKey}:${minuteBucket}`;
  const spendKey = `rl:spend:${actorKey}:${hourBucket}`;

  const tx = redis.multi();
  tx.incr(reqKey);
  tx.expire(reqKey, 90);
  tx.incrby(spendKey, estimatedCostMicrosUsd);
  tx.expire(spendKey, 4_000);
  const res = await tx.exec();

  const reqCount = Number(res?.[0]?.[1] ?? 0);
  const hourlySpend = Number(res?.[2]?.[1] ?? 0);
  const maxRpm = limits?.maxRpm ?? config.WALLET_MAX_RPM;
  const hourlyCap = limits?.hourlySpendCapMicrosUsd ?? config.HOURLY_SPEND_CAP_MICROS_USD;

  if (reqCount > maxRpm) {
    throw new AegisHttpError(429, `RATE_LIMIT_EXCEEDED_${maxRpm}_RPM`);
  }
  if (hourlySpend > hourlyCap) {
    throw new AegisHttpError(429, "DENIAL_OF_WALLET_CIRCUIT_BREAKER_HALT");
  }
}
