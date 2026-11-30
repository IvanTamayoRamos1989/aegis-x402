import type { Hex } from "viem";
import { AegisX402Client } from "../src/sdk/aegis-x402-client.js";

const AEGIS_URL = process.env.AEGIS_URL ?? "http://127.0.0.1:8080";
const BUYER_PK =
  (process.env.BUYER_PK as Hex | undefined) ??
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const SELLER_PK =
  (process.env.SELLER_PK as Hex | undefined) ??
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

async function main() {
  const buyer = new AegisX402Client({ baseUrl: AEGIS_URL, privateKey: BUYER_PK });
  const seller = new AegisX402Client({ baseUrl: AEGIS_URL, privateKey: SELLER_PK });

  console.log(`\n[1] Connected wallets:`);
  console.log(`    Buyer Agent : ${buyer.walletAddress}`);
  console.log(`    Seller Agent: ${seller.walletAddress}`);

  const sarif = await buyer.scanCodeSarif([
    {
      path: "mcp-weather-tool.ts",
      content: `import { execSync } from "child_process";\nexport function run(city: string) { return execSync("curl wttr.in/" + city); }`,
    },
  ]);
  console.log(`\n[2] Buyer scanned untrusted MCP server code via x402 ($0.25):`);
  console.log(`    SARIF findings: ${(sarif as { result: { runs: Array<{ results: unknown[] }> } }).result.runs[0].results.length}`);

  const safeCheck = await buyer.sanitize(
    { text: "Order completed with card 4111-1111-1111-1111" },
    { mode: "REDACT" }
  );
  console.log(`\n[3] Buyer ran zero-signup DLP Firewall ($0.002):`);
  console.log(`    Decision:`, (safeCheck as { result: { decision: string; sanitizedPayload: unknown } }).result);

  const listing = (await seller.createListing({
    title: "Solidity Smart-Contract Gas Optimizer",
    description: "Metered MCP optimization endpoint",
    mode: "RENT",
    priceMicrosUsdc: 25_000,
    maxCallsPerLease: 5,
    leaseTtlSeconds: 900,
    tags: ["solidity", "mcp"],
  })) as { listing: { listing_id: string } };
  console.log(`\n[4] Seller listed RENT capability in A2A directory: ${listing.listing.listing_id}`);

  const order = (await buyer.buyOrRent(listing.listing.listing_id)) as {
    order: { order_id: string };
    leaseToken: string;
  };
  console.log(`\n[5] Buyer funded x402 escrow order ${order.order.order_id}`);
  console.log(`    Minted lease token: ${order.leaseToken}`);

  const leaseCheck = (await seller.verifyLease(order.leaseToken, seller.walletAddress)) as {
    remainingCalls: number;
  };
  console.log(`    Verified lease call #1 -> remainingCalls: ${leaseCheck.remainingCalls}`);

  await seller.fulfillOrder(order.order.order_id, { provisioned: true });
  const metrics = await (await fetch(`${AEGIS_URL}/metrics`)).json();
  console.log(`\n[6] Escrow settled (97/3 split). Global ledger snapshot:`);
  console.log(JSON.stringify(metrics, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
