#Requires -Version 5.1
<#
  Converts the latest Playwright demo WebM to docs/demo.gif.
  Run from repo root after: cd frontend; npm run record:demo
#>
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$results = Join-Path $root "frontend\test-results"
if (-not (Test-Path $results)) {
  Write-Error "No frontend/test-results — run 'cd frontend; npm run record:demo' first."
}
$latest = Get-ChildItem -Path $results -Recurse -Filter "*.webm" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1
if (-not $latest) {
  Write-Error "No .webm found under frontend/test-results"
}
$out = Join-Path $root "docs\demo.gif"
New-Item -ItemType Directory -Path (Split-Path $out) -Force | Out-Null
$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not $ffmpeg) {
  Write-Error "ffmpeg not found on PATH. Install ffmpeg (e.g. winget install ffmpeg) and retry."
}
& ffmpeg -y -i $latest.FullName -vf "fps=10,scale=1200:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse" $out
Write-Host "Wrote $out from $($latest.FullName)"
