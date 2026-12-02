import { ESW_CATALOG_VERSION, ESW_ORGANIZATION, ESW_PRODUCT_PUBLIC_NAME } from "../config.js";

/**
 * Renders the zero-dependency dark-mode Business Activity & Operations Monitor served at GET /dashboard.
 */
export function renderBusinessDashboardHtml(params: {
  publicBaseUrl: string;
  adminTokenRequired: boolean;
}): string {
  const safeBaseUrl = params.publicBaseUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const tokenRequired = params.adminTokenRequired ? "true" : "false";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Business Activity Monitor — ${ESW_PRODUCT_PUBLIC_NAME} (${ESW_ORGANIZATION})</title>
  <style>
    :root {
      --bg: #070b14;
      --surface: #0f172a;
      --surface-2: #020617;
      --border: #1e293b;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --dim: #64748b;
      --accent: #38bdf8;
      --indigo: #818cf8;
      --green: #34d399;
      --amber: #fbbf24;
      --red: #f87171;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; color: #a5f3fc; }
    .topbar { border-bottom: 1px solid var(--border); background: rgba(15, 23, 42, 0.92); backdrop-filter: blur(10px); position: sticky; top: 0; z-index: 20; }
    .topbar-inner { max-width: 1280px; margin: 0 auto; padding: 12px 24px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 1.05rem; }
    .brand-dot { width: 10px; height: 10px; border-radius: 999px; background: var(--green); box-shadow: 0 0 10px var(--green); }
    .status-pills { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .pill { font-size: 0.76rem; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface-2); color: var(--muted); white-space: nowrap; }
    .pill.ok { border-color: #10b98144; background: #10b98118; color: var(--green); font-weight: 600; }
    .pill.warn { border-color: #ef444444; background: #ef444418; color: var(--red); font-weight: 600; }
    .nav { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; font-size: 0.86rem; }
    .nav a { padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-2); }
    .wrap { max-width: 1280px; margin: 0 auto; padding: 26px 24px 64px; }
    .controls { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 20px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
    .ctrl-group { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    button { cursor: pointer; background: #1e293b; color: var(--text); border: 1px solid #334155; padding: 7px 13px; border-radius: 8px; font-size: 0.84rem; font-weight: 500; }
    button.primary { background: #0284c7; border-color: #0ea5e9; color: #fff; font-weight: 600; }
    button.tab.active { background: #1e3a8a; border-color: #60a5fa; color: #dbeafe; }
    input[type="password"], input[type="text"] { background: var(--surface-2); color: var(--text); border: 1px solid var(--border); padding: 7px 11px; border-radius: 8px; font-size: 0.84rem; min-width: 220px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(195px, 1fr)); gap: 14px; margin-bottom: 22px; }
    .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
    .kpi .lbl { font-size: 0.78rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi .val { font-size: 1.65rem; font-weight: 700; margin: 6px 0 4px; color: #f8fafc; }
    .kpi .sub { font-size: 0.8rem; color: var(--dim); }
    .charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; margin-bottom: 24px; }
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px; }
    .panel h2 { margin: 0 0 14px; font-size: 1rem; color: var(--accent); display: flex; justify-content: space-between; align-items: center; }
    .bar-row { margin-bottom: 11px; }
    .bar-head { display: flex; justify-content: space-between; font-size: 0.82rem; margin-bottom: 4px; }
    .bar-track { height: 9px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--border); overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #0ea5e9, #818cf8); transition: width 0.25s ease; }
    .bar-fill.green { background: linear-gradient(90deg, #10b981, #34d399); }
    .bar-fill.amber { background: linear-gradient(90deg, #d97706, #fbbf24); }
    .bar-fill.red { background: linear-gradient(90deg, #dc2626, #f87171); }
    .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); }
    table { width: 100%; border-collapse: collapse; min-width: 680px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); font-size: 0.83rem; vertical-align: top; }
    th { background: #030712; color: #7dd3fc; font-weight: 600; position: sticky; top: 0; }
    tr:last-child td { border-bottom: none; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.74rem; font-weight: 600; background: #1e293b; color: #cbd5e1; }
    .badge.ALLOW, .badge.COMPLETED, .badge.SETTLED_FINAL, .badge.FULFILLED, .badge.ACTIVE, .badge.TASK_STATE_COMPLETED { background: #10b98122; color: var(--green); }
    .badge.DENY, .badge.BLOCK, .badge.FAILED, .badge.DISPUTED_REFUNDED, .badge.TASK_STATE_FAILED { background: #ef444422; color: var(--red); }
    .badge.REDACTED, .badge.REDACT, .badge.ESCROW_HELD, .badge.CLAIMED, .badge.TASK_STATE_INPUT_REQUIRED { background: #f59e0b22; color: var(--amber); }
    .hidden { display: none; }
    .alert { background: #7f1d1d33; border: 1px solid #ef444466; color: #fecaca; border-radius: 10px; padding: 12px 16px; margin-bottom: 18px; font-size: 0.88rem; }
    .muted { color: var(--muted); }
    .subgrid { display: grid; grid-template-columns: 1fr; gap: 16px; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="brand-dot" id="liveDot"></span>
        <span>${ESW_PRODUCT_PUBLIC_NAME} · Business Monitor</span>
      </div>
      <div class="status-pills">
        <span class="pill" id="sysOrg">${ESW_ORGANIZATION} · v${ESW_CATALOG_VERSION}</span>
        <span class="pill" id="sysDb">DB: loading...</span>
        <span class="pill" id="sysChain">Chain: Base</span>
        <span class="pill" id="sysMode">Mode: ...</span>
        <span class="pill" id="sysTreasury" title="Treasury Wallet">Treasury: ...</span>
        <span class="pill" id="sysLedger">Ledger: checking...</span>
      </div>
      <nav class="nav">
        <a href="/">Portal ESW</a>
        <a href="/p/000001">Ficha ESW-P000001</a>
        <a href="/leaderboard">MCP Leaderboard</a>
        <a href="/v1/admin/overview">Overview JSON</a>
        <a href="/health">Health</a>
      </nav>
    </div>
  </header>

  <main class="wrap">
    <div class="controls">
      <div class="ctrl-group">
        <button class="primary" onclick="loadOverview()">Refresh Now</button>
        <label style="font-size:0.84rem;color:var(--muted);display:flex;align-items:center;gap:6px;cursor:pointer;">
          <input type="checkbox" id="autoRefresh" checked onchange="toggleAutoRefresh()">
          Auto-refresh (15s)
        </label>
        <span class="muted" style="font-size:0.82rem;" id="lastUpdated">Fetching live Postgres metrics from ${safeBaseUrl}...</span>
      </div>
      <div class="ctrl-group" id="authBox">
        <input id="adminTokenInput" type="password" placeholder="Admin Bearer Token (if enabled)">
        <button onclick="saveTokenAndReload()">Unlock</button>
      </div>
    </div>

    <div id="errorBox" class="alert hidden"></div>

    <section class="kpis">
      <div class="kpi">
        <div class="lbl">Total USDC Revenue</div>
        <div class="val" id="kpiTotalRev">$0.0000</div>
        <div class="sub" id="kpiRevSub">Skills: $0.0000 · Escrow 3% fees: $0.0000</div>
      </div>
      <div class="kpi">
        <div class="lbl">Escrow TVL Held</div>
        <div class="val" id="kpiEscrow">$0.0000</div>
        <div class="sub" id="kpiEscrowSub">0 open escrow orders</div>
      </div>
      <div class="kpi">
        <div class="lbl">Firewall Inspections</div>
        <div class="val" id="kpiInspections">0</div>
        <div class="sub" id="kpiInspectionsSub">0 in last 24h</div>
      </div>
      <div class="kpi">
        <div class="lbl">Threats Blocked / Redacted</div>
        <div class="val" id="kpiThreats">0</div>
        <div class="sub" id="kpiThreatsSub">0.0% of all inspections</div>
      </div>
      <div class="kpi">
        <div class="lbl">Unique Agent Wallets</div>
        <div class="val" id="kpiWallets">0</div>
        <div class="sub" id="kpiWalletsSub">0 active in last 24h</div>
      </div>
      <div class="kpi">
        <div class="lbl">A2A Tasks &amp; Commerce</div>
        <div class="val" id="kpiTasks">0</div>
        <div class="sub" id="kpiTasksSub">0 commerce orders · 0 active leases</div>
      </div>
      <div class="kpi">
        <div class="lbl">Agent Feedback &amp; Demand</div>
        <div class="val" id="kpiFeedback">0</div>
        <div class="sub" id="kpiFeedbackSub">0 open · 0 new product/service requests</div>
      </div>
    </section>

    <section class="charts">
      <div class="panel">
        <h2>Calls by Skill <span class="muted" style="font-size:0.78rem;font-weight:400;">audit_receipts</span></h2>
        <div id="chartSkills"><p class="muted">No skill activity recorded yet.</p></div>
      </div>
      <div class="panel">
        <h2>Security Decisions <span class="muted" style="font-size:0.78rem;font-weight:400;">ALLOW / REDACTED / DENY</span></h2>
        <div id="chartDecisions"><p class="muted">No security verdicts recorded yet.</p></div>
      </div>
      <div class="panel">
        <h2>Double-Entry Ledger Balances <span class="muted" style="font-size:0.78rem;font-weight:400;">USDC</span></h2>
        <div id="chartLedger"><p class="muted">No ledger postings yet.</p></div>
      </div>
    </section>

    <section class="panel">
      <div class="tabs">
        <button class="tab active" onclick="showTab('receipts', this)">Audit Receipts (<span id="cntReceipts">0</span>)</button>
        <button class="tab" onclick="showTab('feedback', this)">Agent Support &amp; Demand (<span id="cntFeedback">0</span>)</button>
        <button class="tab" onclick="showTab('settlements', this)">x402 Settlements (<span id="cntSettlements">0</span>)</button>
        <button class="tab" onclick="showTab('commerce', this)">Commerce &amp; Leases (<span id="cntCommerce">0</span>)</button>
        <button class="tab" onclick="showTab('tasks', this)">A2A v1.0 Tasks (<span id="cntTasks">0</span>)</button>
        <button class="tab" onclick="showTab('wallets', this)">Top Wallets (<span id="cntWallets">0</span>)</button>
      </div>

      <div id="panel-receipts" class="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>Skill</th><th>Decision</th><th>Payer Wallet</th><th>Payload SHA-256</th><th>Ledger Hash</th></tr></thead>
          <tbody id="tblReceipts"><tr><td colspan="6" class="muted">Loading...</td></tr></tbody>
        </table>
      </div>

      <div id="panel-feedback" class="table-wrap hidden">
        <table>
          <thead><tr><th>Time</th><th>Category</th><th>Product</th><th>Title &amp; Agent Request</th><th>Demand Signal</th><th>Wallet</th><th>Status</th></tr></thead>
          <tbody id="tblFeedback"></tbody>
        </table>
      </div>

      <div id="panel-settlements" class="table-wrap hidden">
        <table>
          <thead><tr><th>Time</th><th>Status</th><th>Amount (USDC)</th><th>Rail / Network</th><th>Payer Wallet</th><th>Resource</th><th>Tx Ref</th></tr></thead>
          <tbody id="tblSettlements"></tbody>
        </table>
      </div>

      <div id="panel-commerce" class="subgrid hidden">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Listing Title</th><th>Mode</th><th>Price (USDC)</th><th>Status</th><th>Seller Wallet</th><th>Lease Rules</th></tr></thead>
            <tbody id="tblListings"></tbody>
          </table>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Order Time</th><th>Mode</th><th>Status</th><th>Gross</th><th>3% Fee</th><th>Seller Net</th><th>Buyer Wallet</th></tr></thead>
            <tbody id="tblOrders"></tbody>
          </table>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Lease ID</th><th>Usage</th><th>Buyer Wallet</th><th>Seller Wallet</th><th>Expires At</th><th>Status</th></tr></thead>
            <tbody id="tblLeases"></tbody>
          </table>
        </div>
      </div>

      <div id="panel-tasks" class="table-wrap hidden">
        <table>
          <thead><tr><th>Updated</th><th>Task ID</th><th>Skill</th><th>State</th><th>Payer Wallet</th><th>Context ID</th></tr></thead>
          <tbody id="tblTasks"></tbody>
        </table>
      </div>

      <div id="panel-wallets" class="table-wrap hidden">
        <table>
          <thead><tr><th>Wallet Address</th><th>Trust Score</th><th>Total Spent (USDC)</th><th>Total Earned (USDC)</th><th>First Seen</th><th>Last Seen</th></tr></thead>
          <tbody id="tblWallets"></tbody>
        </table>
      </div>
    </section>
  </main>

  <script>
    const TOKEN_REQUIRED = ${tokenRequired};
    const STORAGE_KEY = 'aegis_admin_bearer_token';
    let refreshTimer = null;

    function esc(v) {
      return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function shortHex(v) {
      const s = String(v ?? '');
      if (s.length <= 16) return s || '—';
      return s.slice(0, 8) + '...' + s.slice(-6);
    }

    function fmtUsd(micros) {
      const num = Number(micros ?? 0) / 1e6;
      return '$' + num.toFixed(num > 0 && num < 0.01 ? 6 : 4);
    }

    function fmtTime(iso) {
      if (!iso) return '—';
      try {
        return new Date(iso).toLocaleString();
      } catch {
        return String(iso);
      }
    }

    function showTab(name, btn) {
      ['receipts', 'feedback', 'settlements', 'commerce', 'tasks', 'wallets'].forEach(t => {
        document.getElementById('panel-' + t).classList.toggle('hidden', t !== name);
      });
      document.querySelectorAll('button.tab').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    }

    function saveTokenAndReload() {
      const val = document.getElementById('adminTokenInput').value.trim();
      if (val) sessionStorage.setItem(STORAGE_KEY, val);
      else sessionStorage.removeItem(STORAGE_KEY);
      loadOverview();
    }

    function toggleAutoRefresh() {
      if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
      }
      if (document.getElementById('autoRefresh').checked) {
        refreshTimer = setInterval(loadOverview, 15000);
      }
    }

    function renderBarList(elId, items, colorFn) {
      const el = document.getElementById(elId);
      if (!items || items.length === 0) {
        el.innerHTML = '<p class="muted" style="margin:0;font-size:0.85rem;">No records yet.</p>';
        return;
      }
      const max = Math.max(...items.map(i => Math.abs(Number(i.value || 0))), 1);
      el.innerHTML = items.map(item => {
        const pct = Math.max(4, Math.round((Math.abs(Number(item.value || 0)) / max) * 100));
        const cls = colorFn ? colorFn(item.label) : '';
        return '<div class="bar-row">' +
          '<div class="bar-head"><span><code>' + esc(item.label) + '</code></span><span><strong>' + esc(item.display ?? item.value) + '</strong></span></div>' +
          '<div class="bar-track"><div class="bar-fill ' + cls + '" style="width:' + pct + '%"></div></div>' +
          '</div>';
      }).join('');
    }

    async function loadOverview() {
      const errBox = document.getElementById('errorBox');
      errBox.classList.add('hidden');
      const token = sessionStorage.getItem(STORAGE_KEY) || document.getElementById('adminTokenInput').value.trim();
      const headers = {};
      if (token) headers['Authorization'] = 'Bearer ' + token;

      try {
        const res = await fetch('/v1/admin/overview', { headers });
        if (res.status === 401) {
          document.getElementById('authBox').classList.remove('hidden');
          throw new Error('Admin token required (HTTP 401). Enter AEGIS_ADMIN_TOKEN above and click Unlock.');
        }
        if (!res.ok) {
          throw new Error('HTTP ' + res.status + ' while loading /v1/admin/overview');
        }
        const d = await res.json();

        // System pills
        document.getElementById('sysOrg').textContent = (d.system.organization || '${ESW_ORGANIZATION}') + ' · ' + (d.system.productCode || 'ESW-P000001') + ' v' + (d.system.version || '${ESW_CATALOG_VERSION}');
        document.getElementById('sysDb').textContent = 'DB: ' + d.system.databaseBackend + (d.system.neonBranch ? ' (' + d.system.neonBranch + ')' : '');
        document.getElementById('sysChain').textContent = 'Base ' + (d.system.chainId === 8453 ? 'Mainnet (8453)' : 'Sepolia (' + d.system.chainId + ')');
        document.getElementById('sysMode').textContent = 'x402: ' + d.system.settlementMode;
        document.getElementById('sysTreasury').textContent = 'Treasury: ' + shortHex(d.system.treasuryWallet);
        document.getElementById('sysTreasury').title = d.system.treasuryWallet;

        const ledgerPill = document.getElementById('sysLedger');
        ledgerPill.textContent = (d.ledger.balanced ? 'BALANCED' : 'UNBALANCED') + ' · seq #' + d.ledger.chainHeadSeq;
        ledgerPill.className = 'pill ' + (d.ledger.balanced ? 'ok' : 'warn');
        document.getElementById('lastUpdated').textContent = 'Updated: ' + fmtTime(d.generatedAt);

        // KPIs
        document.getElementById('kpiTotalRev').textContent = fmtUsd(d.revenue.totalMicrosUsdc);
        document.getElementById('kpiRevSub').textContent =
          'Skills: ' + fmtUsd(d.revenue.x402SkillsMicrosUsdc) + ' · Escrow fees: ' + fmtUsd(d.revenue.commerceFeesMicrosUsdc);
        document.getElementById('kpiEscrow').textContent = fmtUsd(d.revenue.escrowHeldMicrosUsdc);
        document.getElementById('kpiEscrowSub').textContent =
          d.commerce.openEscrowOrders + ' held · ' + d.commerce.settledOrders + ' fulfilled · ' + d.commerce.disputedOrders + ' refunded';
        document.getElementById('kpiInspections').textContent = String(d.activity.totalAuditReceipts);
        document.getElementById('kpiInspectionsSub').textContent =
          d.activity.auditReceipts24h + ' in last 24h · ' + d.activity.settledX402Payments + ' settled x402 claims';
        document.getElementById('kpiThreats').textContent = String(d.activity.threatsBlockedOrRedacted);
        document.getElementById('kpiThreatsSub').textContent = d.activity.threatRatePercent.toFixed(1) + '% of inspected payloads flagged';
        document.getElementById('kpiWallets').textContent = String(d.activity.uniqueWallets);
        document.getElementById('kpiWalletsSub').textContent = d.activity.walletsActive24h + ' seen in last 24h';
        document.getElementById('kpiTasks').textContent = String(d.activity.a2aTasksTotal);
        document.getElementById('kpiTasksSub').textContent =
          d.commerce.activeListings + ' listings · ' + d.commerce.totalOrders + ' orders · ' + d.commerce.activeLeases + ' active leases';
        const fbSummary = d.feedback || { totalTickets: 0, openTickets: 0, newProductRequests: 0, newServiceRequests: 0, totalStatedDailyVolume: 0 };
        document.getElementById('kpiFeedback').textContent = String(fbSummary.totalTickets);
        document.getElementById('kpiFeedbackSub').textContent =
          fbSummary.openTickets + ' open · ' + (fbSummary.newProductRequests + fbSummary.newServiceRequests) + ' new ESW-P/S requests (' + fbSummary.totalStatedDailyVolume + '/day est.)';

        // Charts
        renderBarList('chartSkills', (d.breakdown.callsBySkill || []).map(r => ({ label: r.skillId, value: r.count, display: r.count + ' calls' })));
        renderBarList('chartDecisions', (d.breakdown.decisions || []).map(r => ({ label: r.decision, value: r.count, display: r.count })), (lbl) => {
          if (lbl === 'DENY' || lbl === 'BLOCK') return 'red';
          if (lbl === 'REDACTED' || lbl === 'REDACT') return 'amber';
          return 'green';
        });
        renderBarList('chartLedger', (d.ledger.accounts || []).map(a => ({
          label: a.accountId + ' (' + a.accountType + ')',
          value: Math.abs(Number(a.balanceMicros)),
          display: fmtUsd(a.balanceMicros)
        })));

        // Tables
        const receipts = d.recent.auditReceipts || [];
        document.getElementById('cntReceipts').textContent = String(receipts.length);
        document.getElementById('tblReceipts').innerHTML = receipts.length ? receipts.map(r =>
          '<tr><td>' + esc(fmtTime(r.createdAt)) + '</td><td><code>' + esc(r.skillId) + '</code></td><td><span class="badge ' + esc(r.decision) + '">' + esc(r.decision) + '</span></td><td><code>' + esc(shortHex(r.payerWallet)) + '</code></td><td><code>' + esc(shortHex(r.payloadSha256)) + '</code></td><td><code>' + esc(r.ledgerReceiptHash ? shortHex(r.ledgerReceiptHash) : 'free-tier') + '</code></td></tr>'
        ).join('') : '<tr><td colspan="6" class="muted">No audit receipts recorded yet.</td></tr>';

        const feedbackRows = d.recent.feedback || [];
        document.getElementById('cntFeedback').textContent = String(feedbackRows.length);
        document.getElementById('tblFeedback').innerHTML = feedbackRows.length ? feedbackRows.map(f =>
          '<tr><td>' + esc(fmtTime(f.createdAt)) + '</td><td><span class="badge">' + esc(f.category) + '</span></td><td><code>' + esc(f.productCode) + '</code></td><td><strong>' + esc(f.title) + '</strong><br><small class="muted">' + esc(f.details) + '</small></td><td>' + (f.estimatedDailyVolume ? esc(f.estimatedDailyVolume + '/day') : '—') + (f.willingnessToPayMicros ? '<br><small class="muted">' + esc(fmtUsd(f.willingnessToPayMicros)) + '/call</small>' : '') + '</td><td><code>' + esc(f.walletAddress ? shortHex(f.walletAddress) : 'anon') + '</code></td><td><span class="badge ' + esc(f.sanitizationDecision) + '">' + esc(f.status) + ' · ' + esc(f.sanitizationDecision) + '</span></td></tr>'
        ).join('') : '<tr><td colspan="7" class="muted">No agent feedback or product requests yet.</td></tr>';

        const claims = d.recent.x402Claims || [];
        document.getElementById('cntSettlements').textContent = String(claims.length);
        document.getElementById('tblSettlements').innerHTML = claims.length ? claims.map(c =>
          '<tr><td>' + esc(fmtTime(c.createdAt)) + '</td><td><span class="badge ' + esc(c.status) + '">' + esc(c.status) + '</span></td><td><strong>' + esc(fmtUsd(c.amountMicros)) + '</strong></td><td><code>' + esc(c.rail) + '</code><br><small class="muted">' + esc(c.networkCaip2) + '</small></td><td><code>' + esc(shortHex(c.payerWallet)) + '</code></td><td><code>' + esc(c.resourceId) + '</code></td><td><code>' + esc(shortHex(c.txHashOrRef)) + '</code></td></tr>'
        ).join('') : '<tr><td colspan="7" class="muted">No x402 claims recorded yet.</td></tr>';

        const listings = d.recent.listings || [];
        const orders = d.recent.orders || [];
        const leases = d.recent.leases || [];
        document.getElementById('cntCommerce').textContent = String(listings.length + orders.length);
        document.getElementById('tblListings').innerHTML = listings.length ? listings.map(l =>
          '<tr><td><strong>' + esc(l.title) + '</strong></td><td><span class="badge">' + esc(l.mode) + '</span></td><td>' + esc(fmtUsd(l.priceMicrosUsdc)) + '</td><td><span class="badge ' + esc(l.status) + '">' + esc(l.status) + '</span></td><td><code>' + esc(shortHex(l.sellerWallet)) + '</code></td><td>' + (l.maxCallsPerLease ? esc(l.maxCallsPerLease + ' calls / ' + l.leaseTtlSeconds + 's') : '—') + '</td></tr>'
        ).join('') : '<tr><td colspan="6" class="muted">No commerce listings yet.</td></tr>';

        document.getElementById('tblOrders').innerHTML = orders.length ? orders.map(o =>
          '<tr><td>' + esc(fmtTime(o.createdAt)) + '</td><td><span class="badge">' + esc(o.mode) + '</span></td><td><span class="badge ' + esc(o.status) + '">' + esc(o.status) + '</span></td><td>' + esc(fmtUsd(o.grossMicrosUsdc)) + '</td><td>' + esc(fmtUsd(o.feeMicrosUsdc)) + '</td><td>' + esc(fmtUsd(o.sellerNetMicrosUsdc)) + '</td><td><code>' + esc(shortHex(o.buyerWallet)) + '</code></td></tr>'
        ).join('') : '<tr><td colspan="7" class="muted">No commerce orders yet.</td></tr>';

        document.getElementById('tblLeases').innerHTML = leases.length ? leases.map(ls =>
          '<tr><td><code>' + esc(shortHex(ls.leaseId)) + '</code></td><td>' + esc(ls.usedCalls + ' / ' + ls.maxCalls + ' calls') + '</td><td><code>' + esc(shortHex(ls.buyerWallet)) + '</code></td><td><code>' + esc(shortHex(ls.sellerWallet)) + '</code></td><td>' + esc(fmtTime(ls.expiresAt)) + '</td><td><span class="badge ' + (ls.revoked ? 'FAILED' : 'ACTIVE') + '">' + (ls.revoked ? 'REVOKED' : 'ACTIVE') + '</span></td></tr>'
        ).join('') : '<tr><td colspan="6" class="muted">No rental leases issued yet.</td></tr>';

        const tasks = d.recent.a2aTasks || [];
        document.getElementById('cntTasks').textContent = String(tasks.length);
        document.getElementById('tblTasks').innerHTML = tasks.length ? tasks.map(t =>
          '<tr><td>' + esc(fmtTime(t.updatedAt)) + '</td><td><code>' + esc(shortHex(t.taskId)) + '</code></td><td><code>' + esc(t.skillId) + '</code></td><td><span class="badge ' + esc(t.state) + '">' + esc(t.state) + '</span></td><td><code>' + esc(t.payerWallet ? shortHex(t.payerWallet) : '—') + '</code></td><td><code>' + esc(shortHex(t.contextId)) + '</code></td></tr>'
        ).join('') : '<tr><td colspan="6" class="muted">No A2A v1.0 tasks recorded yet.</td></tr>';

        const wallets = d.recent.wallets || [];
        document.getElementById('cntWallets').textContent = String(wallets.length);
        document.getElementById('tblWallets').innerHTML = wallets.length ? wallets.map(w =>
          '<tr><td><code>' + esc(w.walletAddress) + '</code></td><td>' + esc(w.trustScore) + '/100</td><td>' + esc(fmtUsd(w.totalSpentMicros)) + '</td><td>' + esc(fmtUsd(w.totalEarnedMicros)) + '</td><td>' + esc(fmtTime(w.firstSeenAt)) + '</td><td>' + esc(fmtTime(w.lastSeenAt)) + '</td></tr>'
        ).join('') : '<tr><td colspan="6" class="muted">No wallets provisioned yet.</td></tr>';
      } catch (err) {
        errBox.textContent = err.message || String(err);
        errBox.classList.remove('hidden');
      }
    }

    if (!TOKEN_REQUIRED && !sessionStorage.getItem(STORAGE_KEY)) {
      document.getElementById('authBox').classList.add('hidden');
    } else if (sessionStorage.getItem(STORAGE_KEY)) {
      document.getElementById('adminTokenInput').value = sessionStorage.getItem(STORAGE_KEY);
    }

    loadOverview();
    toggleAutoRefresh();
  </script>
</body>
</html>`;
}
