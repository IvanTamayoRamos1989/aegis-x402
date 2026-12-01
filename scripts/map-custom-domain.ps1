param(
  [Parameter(Mandatory = $true)]
  [string]$Domain,
  [string]$ProjectId = "mws-middleware-solutions",
  [string]$Region = "us-central1",
  [string]$Service = "aegis-x402"
)

$ErrorActionPreference = "Stop"

Write-Host "Checking verified domains in Google Cloud..."
$verified = (gcloud domains list-user-verified 2>&1 | Out-String)
Write-Host $verified

$parts = $Domain.Split(".")
$rootDomain = if ($parts.Length -ge 2) { ($parts[-2..-1] -join ".") } else { $Domain }
if ($verified -notmatch [regex]::Escape($rootDomain)) {
  Write-Host "`nDomain root '$rootDomain' is not yet verified for this Google account."
  Write-Host "Verify ownership first via: gcloud domains verify $rootDomain"
  Write-Host "Then re-run this script to map $Domain -> $Service."
}

$token = (gcloud auth print-access-token).Trim()
$headers = @{
  Authorization  = "Bearer $token"
  "Content-Type" = "application/json"
}
$baseEndpoint = "https://$Region-run.googleapis.com/apis/domains.cloudrun.com/v1/namespaces/$ProjectId/domainmappings"

$payload = @{
  apiVersion = "domains.cloudrun.com/v1"
  kind       = "DomainMapping"
  metadata   = @{
    name      = $Domain
    namespace = $ProjectId
  }
  spec       = @{
    routeName = $Service
  }
} | ConvertTo-Json -Depth 6

Write-Host "`nCreating Cloud Run DomainMapping via REST API ($Domain -> $Service in $Region)..."
try {
  $created = Invoke-RestMethod -Method Post -Uri $baseEndpoint -Headers $headers -Body $payload
  Write-Host "DomainMapping created successfully."
} catch {
  $statusCode = $null
  $errBody = ""
  if ($_.Exception.Response) {
    $statusCode = [int]$_.Exception.Response.StatusCode
    $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
    $errBody = $reader.ReadToEnd()
  }
  if ($statusCode -eq 409) {
    Write-Host "DomainMapping for $Domain already exists. Fetching DNS records..."
  } else {
    Write-Error "Cloud Run DomainMapping REST API returned HTTP $statusCode`: $errBody`n$($_.Exception.Message)"
  }
}

Write-Host "`nFetching required DNS resourceRecords..."
$desc = Invoke-RestMethod -Method Get -Uri "$baseEndpoint/$Domain" -Headers $headers
if ($desc.status.resourceRecords) {
  $desc.status.resourceRecords | Format-Table name, type, rrdata -AutoSize
} else {
  $desc | ConvertTo-Json -Depth 8
}

Write-Host "`nAfter adding the DNS records above at your registrar, run:"
Write-Host "gcloud run services update $Service --project=$ProjectId --region=$Region --update-env-vars=`"PUBLIC_BASE_URL=https://$Domain`""
