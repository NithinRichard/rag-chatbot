param(
  [int]$Port = 8000
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command ngrok -ErrorAction SilentlyContinue)) {
  Write-Host "ngrok is not installed or not in PATH."
  Write-Host "Install from https://ngrok.com/download, then run this script again."
  exit 1
}

Write-Host "Starting ngrok for http://localhost:$Port ..."
Start-Process -FilePath "ngrok" -ArgumentList "http $Port" -WindowStyle Minimized | Out-Null

Start-Sleep -Seconds 2

try {
  $resp = Invoke-RestMethod -Uri "http://127.0.0.1:4040/api/tunnels" -Method Get
} catch {
  Write-Host "Could not read ngrok local API at :4040."
  Write-Host "Open ngrok manually and copy the HTTPS forwarding URL."
  exit 1
}

$httpsTunnel = $resp.tunnels | Where-Object { $_.proto -eq "https" } | Select-Object -First 1
if (-not $httpsTunnel) {
  Write-Host "No HTTPS tunnel found. Check ngrok output."
  exit 1
}

$publicUrl = $httpsTunnel.public_url.TrimEnd("/")
$webhookUrl = "$publicUrl/api/billing/webhook"

Write-Host ""
Write-Host "Razorpay Webhook URL:"
Write-Host "  $webhookUrl"
Write-Host ""
Write-Host "Razorpay Dashboard setup:"
Write-Host "  - Event: payment_link.paid (and optionally payment.captured)"
Write-Host "  - URL:   $webhookUrl"
Write-Host "  - Secret must match backend/.env -> RAZORPAY_WEBHOOK_SECRET"
Write-Host ""
Write-Host "Keep ngrok running while testing checkout."
