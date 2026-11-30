import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["dist/**", "node_modules/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: "pglite://memory",
      REDIS_URL: "memory",
      X402_SETTLEMENT_MODE: "sandbox",
      BASE_CHAIN_ID: "8453",
      AEGIS_BASE_TREASURY_EVM: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      AEGIS_GATEWAY_TREASURY_EVM: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    },
  },
});
