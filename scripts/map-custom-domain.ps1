param(
  [Parameter(Mandatory = $true)]
  [string]$Domain,
  [string]$ProjectId = "mws-middleware-solutions",
  [string]$Region = "us-central1",
  [string]$Service = "aegis-x402"
)

$ErrorActionPreference = "Stop"

Write-Host "Checking verified domains in Google Cloud..."
$verified = gcloud domains list-user-verified 2>&1
Write-Host $verified

if ($verified -notmatch [regex]::Escape($Domain.Split(".")[-2..-1] -join ".")) {
  Write-Host "`nDomain root not yet verified. Opening/starting Cloud domain verification:"
  gcloud domains verify $Domain
}

Write-Host "`nCreating Cloud Run domain mapping for $Domain -> $Service ($Region)..."
gcloud beta run domain-mappings create `
  --service=$Service `
  --domain=$Domain `
  --project=$ProjectId `
  --region=$Region

Write-Host "`nFetching required DNS records..."
gcloud beta run domain-mappings describe `
  --domain=$Domain `
  --project=$ProjectId `
  --region=$Region

Write-Host "`nAfter adding the DNS records above at your registrar, run:"
Write-Host "gcloud run services update $Service --project=$ProjectId --region=$Region --update-env-vars=`"PUBLIC_BASE_URL=https://$Domain`""
