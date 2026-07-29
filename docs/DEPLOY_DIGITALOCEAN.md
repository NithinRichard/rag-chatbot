# Deploy to DigitalOcean (Droplet + Docker Compose)

This guide takes a fresh DigitalOcean account to a production deployment of
**AI Document Search** on a single Ubuntu Droplet.

| | |
|---|---|
| **Time** | ~45–60 min (first image build is the slow part) |
| **Cost** | ~$24/mo (4 GB Droplet) or ~$48/mo (8 GB, recommended) |
| **Stack** | Same `docker-compose.yml` you run locally + `docker-compose.prod.yml` |

---

## Architecture on the Droplet

```
Internet
   │
   ▼
[Caddy on host :443]  ← auto HTTPS (Let's Encrypt)
   │
   ▼
[frontend Nginx :8080]  → proxies /api → [backend :8000]
                              │
                    [worker]  [postgres + pgvector]  [redis]
```

Postgres and Redis are **not** exposed to the internet in production
(`docker-compose.prod.yml` removes their public ports).

---

## Prerequisites

On your **local machine**:

- SSH client (`ssh`, `ssh-keygen`) — built into Windows 10+ PowerShell
- A **domain name** (optional for first test via IP; required for HTTPS + email)
- API keys ready:
  - [Groq](https://console.groq.com) → `GROQ_API_KEY`
  - [Resend](https://resend.com) → `RESEND_API_KEY` + **verified domain** for email

---

## Step 1 — Generate an SSH key (2 min)

**Windows PowerShell:**

```powershell
ssh-keygen -t ed25519 -f $HOME\.ssh\digitalocean-rag -C "do-rag-prod" -N '""'
Get-Content $HOME\.ssh\digitalocean-rag.pub
```

Copy the full line starting with `ssh-ed25519 AAAA...` — you'll paste it into DigitalOcean.

---

## Step 2 — Create a Droplet (5 min)

1. Sign in at [cloud.digitalocean.com](https://cloud.digitalocean.com).
2. **Create → Droplets**.
3. Choose:
   | Setting | Value |
   |---------|-------|
   | **Region** | Closest to your users (e.g. Bangalore `blr1`, NYC `nyc3`) |
   | **Image** | **Ubuntu 24.04 LTS** |
   | **Size** | **Basic → Regular** — **4 GB RAM / 2 vCPU** ($24/mo) minimum; **8 GB** if you expect large PDFs or multiple users |
   | **Authentication** | **SSH key** → paste your `digitalocean-rag.pub` |
   | **Hostname** | `rag-prod` |
4. **Create Droplet**.
5. Copy the **public IPv4 address** (e.g. `157.230.x.x`).

---

## Step 3 — Cloud firewall (3 min)

1. **Networking → Firewalls → Create Firewall**.
2. **Inbound rules:**
   | Type | Port | Sources |
   |------|------|---------|
   | SSH | 22 | Your IP only (or `0.0.0.0/0` temporarily) |
   | HTTP | 80 | All IPv4, All IPv6 |
   | HTTPS | 443 | All IPv4, All IPv6 |
3. **Outbound:** allow all (default).
4. Attach the firewall to your `rag-prod` Droplet.

> Do **not** open Postgres (5432) or Redis (6379) publicly. The prod compose file keeps them internal.

---

## Step 4 — SSH into the Droplet (1 min)

```powershell
ssh -i $HOME\.ssh\digitalocean-rag root@<DROPLET_IP>
# DigitalOcean Ubuntu images default to root on first login if no other user is set.
# If you created a non-root user, use: ssh -i ... ubuntu@<DROPLET_IP>
```

---

## Step 5 — Bootstrap Docker + app (15–20 min first run)

On the Droplet, run the same bootstrap script used for Oracle (works on x86 Ubuntu too):

```bash
apt-get update -qq && apt-get install -y -qq curl git

curl -fsSL https://raw.githubusercontent.com/NithinRichard/rag-chatbot/main/scripts/bootstrap-oracle-arm.sh \
  | bash -s -- 
```

Or, if you've cloned the repo locally and SCP'd it:

```bash
cd /opt
git clone https://github.com/NithinRichard/rag-chatbot.git ai-doc-search
cd ai-doc-search
bash scripts/bootstrap-oracle-arm.sh
```

The script will:

1. Install Docker + Compose plugin
2. Configure UFW (SSH + port 8080)
3. Clone repo to `/opt/ai-doc-search`
4. Generate `backend/.env` from `production.env.example` (random `JWT_SECRET`, your public IP)
5. Run `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`
6. Wait for `/api/health`

**First build takes 10–20 minutes** (embedding model download + image build).

### Quick smoke test (IP only, no domain yet)

From your laptop:

```powershell
curl http://<DROPLET_IP>:8080/api/health
start http://<DROPLET_IP>:8080
```

---

## Step 6 — Fill in production secrets (5 min)

On the Droplet:

```bash
nano /opt/ai-doc-search/backend/.env
```

**Required changes:**

```bash
# LLM
GROQ_API_KEY=gsk_your_real_key_here

# Auth — your email becomes superuser on first login
ADMIN_EMAILS=you@yourdomain.com

# Email — MUST use a verified domain (not onboarding@resend.dev for real users)
RESEND_API_KEY=re_your_real_key_here
EMAIL_FROM="AI Document Search <noreply@yourdomain.com>"

# Remove or comment out dev-only flag:
# DEV_PASSWORD_RESET_LINK_IN_LOGS=true
```

Restart backend + worker to pick up env changes:

```bash
cd /opt/ai-doc-search
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  up -d --force-recreate backend worker
```

Test email delivery:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  exec backend python scripts/resend_smoke.py you@yourdomain.com
```

---

## Step 7 — Point your domain at the Droplet (5 min)

At your domain registrar (Namecheap, Cloudflare, etc.):

| Type | Name | Value | TTL |
|------|------|-------|-----|
| **A** | `@` | `<DROPLET_IP>` | 300 |
| **A** | `www` | `<DROPLET_IP>` | 300 |

Wait for DNS to propagate (often 5–30 min). Check:

```powershell
nslookup yourdomain.com
```

---

## Step 8 — HTTPS with Caddy (10 min)

Caddy sits on the host, terminates TLS, and proxies to the app on `localhost:8080`.

On the Droplet:

```bash
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt-get update -qq && apt-get install -y caddy
```

Create `/etc/caddy/Caddyfile`:

```bash
cat > /etc/caddy/Caddyfile <<'EOF'
yourdomain.com, www.yourdomain.com {
    reverse_proxy localhost:8080
}
EOF
```

Replace `yourdomain.com` with your real domain.

```bash
systemctl reload caddy
systemctl enable caddy
```

Update `backend/.env` for HTTPS:

```bash
nano /opt/ai-doc-search/backend/.env
```

```bash
FRONTEND_URL=https://yourdomain.com
CORS_ORIGINS=https://yourdomain.com,https://www.yourdomain.com
```

```bash
cd /opt/ai-doc-search
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  up -d --force-recreate backend worker frontend
```

Open **https://yourdomain.com** — you should see the app with a valid certificate.

### UFW after Caddy

Allow HTTPS through the host firewall:

```bash
ufw allow 80/tcp
ufw allow 443/tcp
ufw reload
```

---

## Step 9 — Resend email for production (10 min)

Without a verified domain, Resend only delivers to your Resend account email.

1. Go to [resend.com/domains](https://resend.com/domains) → **Add Domain** → `yourdomain.com`.
2. Add the DNS records Resend gives you (SPF, DKIM, etc.) at your registrar.
3. Wait for **Verified** status.
4. Set in `backend/.env`:
   ```bash
   EMAIL_FROM="AI Document Search <noreply@yourdomain.com>"
   ```
5. Restart backend + worker (see Step 6).

---

## Step 10 — Production smoke test

| Check | Command / action |
|-------|------------------|
| Health | `curl https://yourdomain.com/api/health` |
| Register | Sign up with your `ADMIN_EMAILS` address |
| Verify email | Inbox should receive verification link |
| Upload | Upload a small PDF — watch indexing + auto-intelligence |
| Chat | Ask a question — streaming answer with citations |
| Admin | Visit `/admin` if your email is in `ADMIN_EMAILS` |

---

## Day-2 operations

### Deploy a new version

```bash
ssh -i ~/.ssh/digitalocean-rag root@<DROPLET_IP>
cd /opt/ai-doc-search
git pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

### View logs

```bash
cd /opt/ai-doc-search
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f backend worker
```

### Weekly Postgres backup

```bash
mkdir -p /opt/backups
cat > /etc/cron.weekly/rag-pg-backup <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
ts=$(date +%Y%m%d-%H%M%S)
docker compose -f /opt/ai-doc-search/docker-compose.yml \
               -f /opt/ai-doc-search/docker-compose.prod.yml \
  exec -T postgres pg_dump -U rag -d rag -Fc \
  > /opt/backups/rag-${ts}.dump
ls -1t /opt/backups/rag-*.dump | tail -n +9 | xargs -r rm --
EOF
chmod +x /etc/cron.weekly/rag-pg-backup
```

### Droplet snapshots

In DigitalOcean: **Droplet → Snapshots → Take Snapshot** before major upgrades.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| Can't SSH | Wrong key or firewall | Check DO firewall allows port 22 from your IP |
| `http://IP:8080` times out | UFW or DO firewall | Allow 8080 in UFW; or use Caddy on 443 only |
| Backend `Restarting` | OOM during embedding warmup | Set `SKIP_EMBEDDING_WARMUP=1` in `.env`, recreate backend |
| Chat says no Groq key | `.env` not loaded | `--force-recreate backend worker` after editing `.env` |
| No verification email | Resend sandbox sender | Verify domain; use `noreply@yourdomain.com` |
| HTTPS certificate error | DNS not propagated | Wait; ensure A record points to Droplet IP |
| 502 from Caddy | App not up yet | `docker compose ps` — wait for backend `healthy` |

---

## Cost summary

| Item | Monthly |
|------|---------|
| Droplet 4 GB / 2 vCPU | ~$24 |
| Droplet 8 GB / 4 vCPU (recommended) | ~$48 |
| Domain | ~$10–15/year |
| Groq API | Pay-as-you-go (free tier available) |
| Resend | Free tier (3k emails/mo) |

---

## When to upgrade

Move to a larger Droplet or split services when:

- PDF indexing is slow under concurrent uploads (worker is CPU-bound)
- RAM usage stays above 85% during embedding (`docker stats`)
- You need managed Postgres with HA (DigitalOcean Managed DB — confirm **pgvector** support first, or keep self-hosted Postgres in Compose)

For most demos, portfolios, and early users, a **single 8 GB Droplet** is enough.
