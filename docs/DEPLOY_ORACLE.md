# Deploy to Oracle Cloud Free Tier (ARM)

This guide takes a fresh Oracle Cloud account to a publicly reachable
production deployment of AI Document Search on a **free-forever**
ARM VM (4 OCPU, 24 GB RAM, 200 GB block storage).

Total time: **~1.5 hours** (most of it waiting for verification + image pull).
Total cost: **$0/month** (within Oracle's always-free limits).

## Why Oracle Free Tier

| | Why it wins |
|---|---|
| **Always-free** | Not a 90-day trial. The "Always Free" Ampere A1 shape is permanently free. |
| **Generous specs** | 4 OCPU + 24 GB RAM is enough to run the full stack with headroom. |
| **Same Docker Compose** | Your `docker-compose.yml` runs identically — no platform-specific YAML. |
| **One bill, no per-service charges** | Unlike Railway/Render, you don't pay per container. |

## Prerequisites on your local machine

- A working SSH client (`ssh` and `ssh-keygen`) — built into PowerShell on Windows 10+.
- A credit card for Oracle account verification (you will **not** be charged on the free tier; Oracle requires the card to deter abuse).

## Step 1 — Generate an SSH key (2 min)

On Windows PowerShell:

```powershell
ssh-keygen -t ed25519 -f $HOME\.ssh\oracle-rag -C "oracle-free-rag" -N '""'
# show the public key — you'll paste this into Oracle in step 3
Get-Content $HOME\.ssh\oracle-rag.pub
```

You should see a single line starting with `ssh-ed25519 AAAA...`. Copy the
entire line to clipboard.

## Step 2 — Create an Oracle Cloud account (15 min + verification wait)

1. Go to <https://www.oracle.com/cloud/free/>
2. Click **"Start for free"**.
3. Fill in the form. Important fields:
   - **Country**: pick your real country (this locks the home region — pick the one closest to your audience).
   - **Email** and **password** for the cloud account.
4. Verify your email.
5. Provide a phone number — receive SMS code.
6. Provide a credit/debit card. Oracle does a **1 USD verification charge** that is automatically refunded. They will **not** charge ongoing.
7. Submit. Wait. Verification usually takes **5–30 minutes** but can take up to a day. You'll get an email saying "Your account is ready".

> Tip: if you get stuck on the card step (some Indian cards are rejected),
> try a different card or wait a few hours and retry — Oracle uses 3DS and
> some banks block it the first time.

## Step 3 — Create the ARM VM (10 min)

1. Sign in at <https://cloud.oracle.com>.
2. Top-left hamburger menu → **Compute → Instances**.
3. Click **Create instance**.
4. Fill in:
   - **Name**: `rag-prod` (or whatever)
   - **Compartment**: leave default (root)
   - **Image and shape** → click **Edit**:
     - Image: **Canonical Ubuntu 22.04** (or 24.04). Make sure the architecture is **aarch64**.
     - Shape: **Ampere → VM.Standard.A1.Flex**
     - OCPU count: **4**
     - Memory (GB): **24**
     - *(this uses the entire always-free ARM allowance)*
   - **Networking**:
     - VCN: leave default (Oracle auto-creates one if this is your first VM)
     - Subnet: leave default (public subnet)
     - Public IP: **Assign a public IPv4 address** (default)
   - **Add SSH keys**:
     - Choose **Paste public keys**
     - Paste the contents of `oracle-rag.pub` from Step 1
   - **Boot volume**: leave at the default (47 GB; free tier allows up to 200 GB total block storage)
5. Click **Create**. Wait ~2 minutes for **Provisioning → Running**.
6. Copy the **Public IP address** shown on the instance page. You'll need it next.

> If you get **"Out of host capacity"** — Oracle's free ARM capacity in
> your region is full. Either pick a different home region (during signup)
> or retry every few hours. There are GitHub gists with retry scripts.

## Step 4 — Open the firewall (5 min)

Two firewalls block inbound traffic by default — both need to allow port 8080.

### 4a. Oracle's "Security List" (cloud firewall)

1. In the cloud console: **Networking → Virtual Cloud Networks**.
2. Click your VCN (auto-created in Step 3) → click the **public subnet** → click the **Default Security List**.
3. Click **Add Ingress Rules**:
   - Source CIDR: `0.0.0.0/0`
   - IP Protocol: **TCP**
   - Destination Port Range: `8080`
   - Description: `ai-doc-search frontend`
4. Save. (If you want direct API access too, repeat for port `8000`. Optional.)

### 4b. Ubuntu's UFW (host firewall)

Done automatically by the bootstrap script in Step 6. No manual action.

## Step 5 — SSH into the VM (1 min)

From your local PowerShell:

```powershell
ssh -i $HOME\.ssh\oracle-rag ubuntu@<your-vm-public-ip>
# accept the host fingerprint with `yes`
```

You should land at a prompt like `ubuntu@rag-prod:~$`.

## Step 6 — Run the bootstrap script (10–15 min for first build)

On the VM:

```bash
sudo apt-get update -qq && sudo apt-get install -y -qq curl

# Download and run the bootstrap script straight from your repo:
curl -fsSL https://raw.githubusercontent.com/NithinRichard/rag-chatbot/main/scripts/bootstrap-oracle-arm.sh \
  | sudo REPO_URL=https://github.com/NithinRichard/rag-chatbot.git bash
```

What this does:

1. Installs Docker + Compose plugin from Docker's official repo.
2. Configures UFW: deny everything inbound except SSH and port 8080.
3. Clones the repo into `/opt/ai-doc-search`.
4. Generates `backend/.env` from `backend/production.env.example` with:
   - A freshly randomized `JWT_SECRET` (64-char hex)
   - Your public IP auto-detected and substituted into `CORS_ORIGINS` / `FRONTEND_URL`
5. Builds the images and runs `docker compose up -d` with the `prod` override.
6. Waits up to 5 minutes for `/api/health` to respond OK.

> First run takes 10–15 minutes because building `langchain-ollama`,
> `fastembed`, and downloading the BGE embedding model is heavy on the
> ARM CPU. Subsequent rebuilds are <2 minutes thanks to layer caching.

## Step 7 — Fill in real secrets (5 min)

The bootstrap leaves placeholders for keys you must paste yourself:

```bash
sudo nano /opt/ai-doc-search/backend/.env
```

Replace:

```bash
GROQ_API_KEY=gsk-...                            # from console.groq.com
RESEND_API_KEY=re_...                           # from resend.com
EMAIL_FROM="AI Document Search <onboarding@resend.dev>"  # or your verified-domain sender
ADMIN_EMAILS=you@yourmail.com
```

Then restart **just the backend + worker** so they pick up the new env (no need to rebuild images):

```bash
cd /opt/ai-doc-search
sudo docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  up -d --force-recreate backend worker
```

## Step 8 — Smoke test (3 min)

From your laptop:

```powershell
# health endpoint — should return llm_provider=groq, llm_model=llama-3.3-70b-versatile
curl http://<your-vm-public-ip>:8080/api/health

# open the app
start http://<your-vm-public-ip>:8080
```

Sign up with your admin email, upload a small PDF, ask a question. You should get streaming citations within ~3 seconds.

## Step 9 — Updates from now on

To deploy a new commit:

```bash
ssh -i $HOME\.ssh\oracle-rag ubuntu@<vm-ip>
cd /opt/ai-doc-search
git pull
sudo docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

For a zero-downtime-ish update (no full rebuild), use:

```bash
sudo docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  up -d --no-deps --build backend worker frontend
```

(Postgres + Redis are left alone — only the app layers are rebuilt.)

## Step 10 — Backups (recommended even for demo scope)

A weekly Postgres dump to `/opt/backups` (which is on the persistent boot
volume) covers most "oh no" scenarios for free:

```bash
sudo mkdir -p /opt/backups
sudo tee /etc/cron.weekly/rag-pg-backup <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
ts=$(date +%Y%m%d-%H%M%S)
docker compose -f /opt/ai-doc-search/docker-compose.yml \
               -f /opt/ai-doc-search/docker-compose.prod.yml \
  exec -T postgres pg_dump -U rag -d rag -Fc \
  > /opt/backups/rag-${ts}.dump
# keep last 8 weekly dumps
ls -1t /opt/backups/rag-*.dump | tail -n +9 | xargs -r rm --
EOF
sudo chmod +x /etc/cron.weekly/rag-pg-backup
```

Restore: `docker compose exec -T postgres pg_restore -U rag -d rag --clean --if-exists < /opt/backups/rag-<ts>.dump`.

## Common failures and fixes

| Symptom | Likely cause | Fix |
|---|---|---|
| `Out of host capacity` when creating the VM | Region full | Retry in a few hours, or change home region |
| `Permission denied (publickey)` on SSH | Wrong key file or wrong username | `ssh -i ~/.ssh/oracle-rag ubuntu@…` (must be `ubuntu` for Canonical image) |
| Connection times out on `http://<ip>:8080` | Security list not updated | Step 4a — add ingress rule on TCP 8080 |
| Backend stuck in `Restarting` | First-boot OOM during embedding warmup | Set `SKIP_EMBEDDING_WARMUP=1` in `.env`, restart. First upload will be slow but works. |
| `LLM error: GROQ_API_KEY is not set` in chat | `.env` not saved or container not recreated | Step 7 — re-run the `--force-recreate backend worker` command |
| Frontend 502 from Nginx | Backend not healthy yet | `docker compose logs backend` — wait 60s after first boot |

## When you outgrow the free tier

Signs it's time to leave Oracle Free Tier:
- Sustained > 10 concurrent users (24 GB RAM holds it, but 4 OCPU is the bottleneck).
- You buy a domain and want a CDN (Cloudflare in front of the VM is enough — no need to migrate).
- You want regional redundancy (move to Fly.io's paid tier or AWS).

For most demos, portfolios, and Show HN launches, you'll never need to leave.
