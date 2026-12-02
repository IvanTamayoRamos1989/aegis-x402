CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Zero-signup wallet registry (auto-provisioned on first x402 payment or commerce listing)
CREATE TABLE wallets (
  wallet_address       TEXT PRIMARY KEY,
  first_seen_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  total_spent_micros   BIGINT NOT NULL DEFAULT 0,
  total_earned_micros  BIGINT NOT NULL DEFAULT 0,
  trust_score          INTEGER NOT NULL DEFAULT 100 CHECK (trust_score BETWEEN 0 AND 100)
);

-- Atomic anti-replay & settlement ledger for HTTP 402 (EIP-3009 USDC)
CREATE TABLE x402_claims (
  claim_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payer_wallet         TEXT NOT NULL REFERENCES wallets(wallet_address),
  rail                 TEXT NOT NULL CHECK (rail IN ('X402_EXACT_BASE_USDC','X402_CIRCLE_GATEWAY')),
  network_caip2        TEXT NOT NULL,
  asset_code           TEXT NOT NULL DEFAULT 'USDC',
  unique_nonce         TEXT NOT NULL,
  amount_micros        BIGINT NOT NULL CHECK (amount_micros > 0),
  status               TEXT NOT NULL CHECK (status IN ('CLAIMED','SETTLED_FINAL','FAILED','REFUNDED')),
  tx_hash_or_ref       TEXT,
  resource_id          TEXT NOT NULL,
  client_ip            TEXT,
  expires_at           TIMESTAMPTZ NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (network_caip2, asset_code, payer_wallet, unique_nonce)
);

-- Double-entry cryptographic hash-chained ledger (USDC micros: 1 USD = 1,000,000 micros)
CREATE TABLE ledger_accounts (
  account_id           TEXT PRIMARY KEY,
  account_type         TEXT NOT NULL CHECK (account_type IN ('ASSET','LIABILITY','REVENUE','EXPENSE','EQUITY')),
  currency             TEXT NOT NULL DEFAULT 'USDC',
  allow_negative       BOOLEAN NOT NULL DEFAULT false,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO ledger_accounts (account_id, account_type, currency, allow_negative) VALUES
  ('asset:base_usdc_treasury',   'ASSET',     'USDC', true),
  ('escrow:a2a_commerce_usdc',   'LIABILITY', 'USDC', false),
  ('revenue:x402_skills_usdc',   'REVENUE',   'USDC', false),
  ('revenue:commerce_fee_usdc',  'REVENUE',   'USDC', false)
ON CONFLICT DO NOTHING;

CREATE TABLE ledger_chain_head (
  singleton            BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton = TRUE),
  last_seq             BIGINT NOT NULL DEFAULT 0,
  last_hash            BYTEA NOT NULL
);

INSERT INTO ledger_chain_head (singleton, last_seq, last_hash)
VALUES (TRUE, 0, decode('0000000000000000000000000000000000000000000000000000000000000000', 'hex'))
ON CONFLICT DO NOTHING;

CREATE TABLE ledger_transactions (
  tx_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq                  BIGINT UNIQUE NOT NULL,
  idempotency_key      TEXT NOT NULL UNIQUE,
  event_type           TEXT NOT NULL,
  wallet_address       TEXT,
  claim_id             UUID REFERENCES x402_claims(claim_id),
  prev_hash            BYTEA NOT NULL,
  receipt_hash         BYTEA NOT NULL UNIQUE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ledger_entries (
  entry_id             BIGSERIAL PRIMARY KEY,
  tx_id                UUID NOT NULL REFERENCES ledger_transactions(tx_id),
  account_id           TEXT NOT NULL REFERENCES ledger_accounts(account_id),
  amount_micros        BIGINT NOT NULL CHECK (amount_micros <> 0),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION enforce_double_entry_balance() RETURNS TRIGGER AS $$
DECLARE v_sum BIGINT;
BEGIN
  SELECT COALESCE(SUM(amount_micros), 0) INTO v_sum
  FROM ledger_entries WHERE tx_id = NEW.tx_id;
  IF v_sum <> 0 THEN
    RAISE EXCEPTION 'LEDGER_IMBALANCE: tx_id % sum % != 0', NEW.tx_id, v_sum;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_double_entry_balance
AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_double_entry_balance();

-- Wallet-native A2A & MCP Buy / Rent / Pay-per-call Commerce Clearinghouse
CREATE TABLE commerce_listings (
  listing_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_wallet        TEXT NOT NULL REFERENCES wallets(wallet_address),
  title                TEXT NOT NULL,
  description          TEXT NOT NULL,
  mode                 TEXT NOT NULL CHECK (mode IN ('BUY','RENT','PAY_PER_CALL')),
  price_micros_usdc    BIGINT NOT NULL CHECK (price_micros_usdc > 0),
  endpoint_url         TEXT,
  tags                 TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  max_calls_per_lease  INTEGER,
  lease_ttl_seconds    INTEGER,
  status               TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE commerce_orders (
  order_id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id             UUID NOT NULL REFERENCES commerce_listings(listing_id),
  buyer_wallet           TEXT NOT NULL REFERENCES wallets(wallet_address),
  seller_wallet          TEXT NOT NULL REFERENCES wallets(wallet_address),
  mode                   TEXT NOT NULL CHECK (mode IN ('BUY','RENT','PAY_PER_CALL')),
  gross_micros_usdc      BIGINT NOT NULL CHECK (gross_micros_usdc > 0),
  fee_micros_usdc        BIGINT NOT NULL CHECK (fee_micros_usdc >= 0),
  seller_net_micros_usdc BIGINT NOT NULL CHECK (seller_net_micros_usdc >= 0),
  status                 TEXT NOT NULL CHECK (status IN ('ESCROW_HELD','FULFILLED','DISPUTED_REFUNDED')),
  x402_claim_id          UUID REFERENCES x402_claims(claim_id),
  fulfillment_payload    JSONB,
  dispute_reason         TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at             TIMESTAMPTZ
);

CREATE TABLE commerce_leases (
  lease_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id             UUID NOT NULL REFERENCES commerce_orders(order_id),
  listing_id           UUID NOT NULL REFERENCES commerce_listings(listing_id),
  buyer_wallet         TEXT NOT NULL REFERENCES wallets(wallet_address),
  seller_wallet        TEXT NOT NULL REFERENCES wallets(wallet_address),
  token_hash           TEXT NOT NULL UNIQUE,
  max_calls            INTEGER NOT NULL CHECK (max_calls > 0),
  used_calls           INTEGER NOT NULL DEFAULT 0 CHECK (used_calls >= 0),
  expires_at           TIMESTAMPTZ NOT NULL,
  revoked              BOOLEAN NOT NULL DEFAULT FALSE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Cryptographic Ed25519 signed execution audit receipts
CREATE TABLE audit_receipts (
  receipt_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payer_wallet         TEXT NOT NULL REFERENCES wallets(wallet_address),
  skill_id             TEXT NOT NULL,
  payload_sha256       TEXT NOT NULL,
  decision             TEXT NOT NULL,
  signature_b64        TEXT NOT NULL,
  ledger_receipt_hash  TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Stateful A2A v1.0 Tasks (multi-turn context tracking, status, history & artifacts)
CREATE TABLE a2a_tasks (
  task_id              UUID PRIMARY KEY,
  context_id           UUID NOT NULL,
  payer_wallet         TEXT REFERENCES wallets(wallet_address),
  skill_id             TEXT NOT NULL,
  state                TEXT NOT NULL CHECK (state IN (
                         'TASK_STATE_SUBMITTED',
                         'TASK_STATE_WORKING',
                         'TASK_STATE_INPUT_REQUIRED',
                         'TASK_STATE_COMPLETED',
                         'TASK_STATE_FAILED',
                         'TASK_STATE_CANCELED'
                       )),
  history              JSONB NOT NULL DEFAULT '[]'::jsonb,
  artifacts            JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata             JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_commerce_listings_status ON commerce_listings (status, mode);
CREATE INDEX idx_commerce_orders_wallets ON commerce_orders (buyer_wallet, seller_wallet, status);
CREATE INDEX idx_audit_receipts_payer ON audit_receipts (payer_wallet, created_at DESC);
CREATE INDEX idx_a2a_tasks_context ON a2a_tasks (context_id, created_at DESC);

-- Persistent rate-limit & daily free-tier counters (multi-instance Cloud Run safe)
CREATE TABLE IF NOT EXISTS quota_counters (
  key        TEXT PRIMARY KEY,
  count      BIGINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
);

-- Agent customer service & new product/service demand signals
CREATE TABLE IF NOT EXISTS agent_feedback (
  feedback_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_address             TEXT,
  product_code               TEXT NOT NULL DEFAULT 'ESW-P000001',
  category                   TEXT NOT NULL CHECK (category IN (
                               'SUPPORT_ISSUE',
                               'FALSE_POSITIVE',
                               'MISSED_THREAT',
                               'PRODUCT_IMPROVEMENT',
                               'NEW_PRODUCT_REQUEST',
                               'NEW_SERVICE_REQUEST'
                             )),
  title                      TEXT NOT NULL,
  details                    TEXT NOT NULL,
  related_receipt_id         TEXT,
  related_skill_id           TEXT,
  willingness_to_pay_micros  BIGINT,
  estimated_daily_volume     INTEGER,
  sanitization_decision      TEXT NOT NULL DEFAULT 'ALLOW',
  status                     TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','REVIEWED','PLANNED','SHIPPED')),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Live auto-updating MCP Trust & Security Registry
CREATE TABLE IF NOT EXISTS mcp_trust_registry (
  repo_slug       TEXT PRIMARY KEY,
  server_name     TEXT NOT NULL,
  repo_url        TEXT,
  category        TEXT NOT NULL DEFAULT 'general',
  stars           INTEGER NOT NULL DEFAULT 0,
  score           INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  grade           TEXT NOT NULL,
  error_count     INTEGER NOT NULL DEFAULT 0,
  warning_count   INTEGER NOT NULL DEFAULT 0,
  rules_triggered TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  source_mode     TEXT NOT NULL DEFAULT 'static-audit',
  scanned_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_feedback_cat_created ON agent_feedback (category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_trust_score ON mcp_trust_registry (score DESC, stars DESC);
