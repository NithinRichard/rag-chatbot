param(
  [string]$ApiBase = "http://localhost:8000",
  [string]$BackendContainer = "ai-doc-search-backend"
)

$ErrorActionPreference = "Stop"

Write-Host "Running auth smoke..."
docker cp "./scripts/auth_regression_smoke.py" "${BackendContainer}:/app/auth_regression_smoke.py" | Out-Null
docker exec $BackendContainer python /app/auth_regression_smoke.py

Write-Host ""
Write-Host "Running brief smoke..."
docker cp "./scripts/brief_regression_smoke.py" "${BackendContainer}:/app/brief_regression_smoke.py" | Out-Null
docker exec $BackendContainer python /app/brief_regression_smoke.py

Write-Host ""
Write-Host "PASS: all smoke scripts completed."
