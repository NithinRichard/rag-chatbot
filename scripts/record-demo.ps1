#Requires -Version 5.1
<#
  Record automated browser demo (WebM) then convert to docs/demo.gif.
  Prerequisites: docker compose up -d, backend .env with GROQ_API_KEY + JWT_SECRET,
  ffmpeg on PATH, Playwright chromium: cd frontend && npx playwright install chromium
#>
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot | Split-Path -Parent
Set-Location (Join-Path $root "frontend")
if (-not (Get-Command npx -ErrorAction SilentlyContinue)) { Write-Error "npx not found (install Node.js)" }
$env:E2E_BASE_URL = if ($env:E2E_BASE_URL) { $env:E2E_BASE_URL } else { "http://localhost:8080" }
Write-Host "E2E_BASE_URL=$env:E2E_BASE_URL"
npx playwright install chromium 2>$null
npm run record:demo
Set-Location $root
& (Join-Path $root "scripts\demo-webm-to-gif.ps1")
