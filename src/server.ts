import { pathToFileURL } from "node:url";
import { buildAegisApp } from "./app.js";
import { config } from "./config.js";

export async function startServer() {
  const ctx = await buildAegisApp();
  await ctx.app.listen({ host: config.HOST, port: config.PORT });
  console.log(
    JSON.stringify({
      status: "listening",
      service: "aegis-x402",
      url: `http://${config.HOST}:${config.PORT}`,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      settlementMode: config.X402_SETTLEMENT_MODE,
      chainId: config.BASE_CHAIN_ID,
      treasuryWallet: config.AEGIS_BASE_TREASURY_EVM,
    })
  );

  const shutdown = async () => {
    await ctx.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  return ctx;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
