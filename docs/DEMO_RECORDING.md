# Demo GIF (`docs/demo.gif`)

The README shows an animated walkthrough: **upload a PDF → ask several questions → see streaming answers with citation chips** (filename · page).

## Option A — Automated (Playwright + ffmpeg)

**Prerequisites:** Docker stack running (`docker compose up -d`), `GROQ_API_KEY` and `JWT_SECRET` in `backend/.env`, Chromium for Playwright (`cd frontend && npx playwright install chromium`), and **ffmpeg** on your PATH.

From the **repository root** (Windows PowerShell):

```powershell
.\scripts\record-demo.ps1
```

Or step by step:

```powershell
cd frontend
npx playwright install chromium   # once
$env:E2E_BASE_URL = "http://localhost:8080"
npm run record:demo
cd ..
.\scripts\demo-webm-to-gif.ps1
```

The script looks for the latest `*.webm` under `frontend/test-results/` and writes `docs/demo.gif`.

**Tune GIF size:** edit `demo-webm-to-gif.ps1` (`fps`, `scale` width).

## Option B — Manual (ScreenToGif on Windows, Kap on macOS)

1. Start the app: `docker compose up -d` → open `http://localhost:8080`.
2. **Record** the browser window (1280×800 or similar). Keep it under ~90 seconds for a reasonable GIF size.
3. **Flow:** Register (or log in) → upload a PDF → wait until indexing shows **chunks** → ask **2–3 questions** → ensure **source chips** (e.g. `… · p.3`) appear under answers.
4. Export as **GIF**, save as **`docs/demo.gif`** in this repo.
5. Commit the file so the README image works on GitHub.

## Option C — Only video

If you prefer not to use GIF, record to MP4 and link it from the README; GitHub does not embed MP4 in the readme like GIF.
