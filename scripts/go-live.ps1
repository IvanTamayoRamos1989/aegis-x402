param(
  [string]$GitHubUser = "IvanTamayoRamos1989",
  [string]$RepoName = "aegis-x402",
  [string]$SafeMultisigAddress,
  [string]$CustomDomain
)

$ErrorActionPreference = "Stop"
Set-Location (Resolve-Path "$PSScriptRoot\..")

Write-Host "=== MWS Aegis-x402 Guided Go-Live Launcher ===" -ForegroundColor Cyan

# 1. Verify clean build & tests
Write-Host "`n[1/4] Verifying local build & Vitest suite..." -ForegroundColor Yellow
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 2. npm publish (interactive login check)
Write-Host "`n[2/4] Checking npm login..." -ForegroundColor Yellow
npm whoami 2>$null
if ($LASTEXITCODE -ne 0) {
  Write-Host "Running npm login..." -ForegroundColor Cyan
  npm login
}
$pubChoice = Read-Host "Publish aegis-x402@1.0.0 to public npm now? (y/N)"
if ($pubChoice -match "^[Yy]$") {
  npm publish --access public
}

# 3. GitHub push
Write-Host "`n[3/4] Checking Git remote 'origin'..." -ForegroundColor Yellow
$remotes = git remote 2>$null
if ($remotes -notcontains "origin") {
  $repoUrl = "https://github.com/$GitHubUser/$RepoName.git"
  Write-Host "Adding remote origin -> $repoUrl (create empty repo at https://github.com/new first)"
  git remote add origin $repoUrl
}
$pushChoice = Read-Host "Push local 'main' branch to GitHub origin now? (y/N)"
if ($pushChoice -match "^[Yy]$") {
  git push -u origin main
}

# 4. Base Mainnet (8453) + Safe Multisig & Custom Domain cutover
Write-Host "`n[4/4] Base Mainnet (8453) & Custom Domain Cutover..." -ForegroundColor Yellow
if ($SafeMultisigAddress) {
  if ($SafeMultisigAddress -notmatch "^0x[a-fA-F0-9]{40}$") {
    throw "Invalid Safe Multisig EVM address: $SafeMultisigAddress"
  }
  Write-Host "Switching Cloud Run (mws-middleware-solutions) to Base Mainnet (8453) with treasury $SafeMultisigAddress..."
  gcloud run services update aegis-x402 `
    --project=mws-middleware-solutions `
    --region=us-central1 `
    --update-env-vars="BASE_CHAIN_ID=8453,BASE_RPC_URL=https://mainnet.base.org,AEGIS_BASE_TREASURY_EVM=$SafeMultisigAddress,AEGIS_GATEWAY_TREASURY_EVM=$SafeMultisigAddress"
} else {
  Write-Host "Skipped Mainnet cutover (pass -SafeMultisigAddress 0x... when ready to switch from Base Sepolia 84532)."
}

if ($CustomDomain) {
  & "$PSScriptRoot\map-custom-domain.ps1" -Domain $CustomDomain
} else {
  Write-Host "Skipped custom domain mapping (pass -CustomDomain api.yourdomain.com when ready)."
}

Write-Host "`nDone! Directory submission manifest: .\DISTRIBUTION_MANIFEST.json" -ForegroundColor Green
