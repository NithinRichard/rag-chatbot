#!/usr/bin/env bash
#
# scripts/bootstrap-oracle-arm.sh
# ------------------------------------------------------------------------------
# One-shot deployment script for a fresh Oracle Cloud Free Tier
# Ubuntu 22.04 / 24.04 (ARM64 / Ampere A1) VM.
#
# What it does
#   1. Hardens the firewall (UFW) to allow only SSH and the app port.
#   2. Installs Docker Engine + Compose plugin (official Docker repo).
#   3. Clones the repository (or uses an existing checkout via $REPO_DIR).
#   4. Drops a production .env in place from production.env.example if missing.
#   5. Runs `docker compose up -d --build` and tails health until green.
#
# Idempotent — safe to run again after a code change.
#
# Usage (on the VM)
#   curl -fsSL https://raw.githubusercontent.com/<owner>/<repo>/main/scripts/bootstrap-oracle-arm.sh | bash
#   # OR after git clone:
#   sudo bash scripts/bootstrap-oracle-arm.sh
#
# Required env vars (or interactive prompts)
#   REPO_URL    — git URL of your repo (default: this repo's origin)
#   REPO_BRANCH — branch to deploy (default: main)
#   APP_PORT    — public port for the frontend (default: 8080)
# ------------------------------------------------------------------------------

set -euo pipefail

# ── colors ───────────────────────────────────────────────────────────────────
if [[ -t 1 ]]; then
  C_BLUE=$'\e[34m'; C_GREEN=$'\e[32m'; C_YELLOW=$'\e[33m'; C_RED=$'\e[31m'; C_RESET=$'\e[0m'
else
  C_BLUE=""; C_GREEN=""; C_YELLOW=""; C_RED=""; C_RESET=""
fi
say()  { echo "${C_BLUE}==>${C_RESET} $*"; }
ok()   { echo "${C_GREEN}OK${C_RESET}  $*"; }
warn() { echo "${C_YELLOW}!!${C_RESET}  $*"; }
die()  { echo "${C_RED}xx${C_RESET}  $*" >&2; exit 1; }

# ── must run as root (or via sudo) ────────────────────────────────────────────
if [[ $EUID -ne 0 ]]; then
  die "Run as root or via sudo: sudo bash $0"
fi

REPO_URL="${REPO_URL:-https://github.com/NithinRichard/rag-chatbot.git}"
REPO_BRANCH="${REPO_BRANCH:-main}"
APP_PORT="${APP_PORT:-8080}"
APP_USER="${APP_USER:-ubuntu}"
APP_DIR="/opt/ai-doc-search"

say "Repo:   $REPO_URL  ($REPO_BRANCH)"
say "Port:   $APP_PORT (frontend)"
say "User:   $APP_USER"
say "Dir:    $APP_DIR"
echo

# ── 1. system update + basics ─────────────────────────────────────────────────
say "Updating apt and installing prerequisites…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg lsb-release ufw git jq
ok "apt prereqs installed"

# ── 2. firewall (UFW) ─────────────────────────────────────────────────────────
say "Configuring UFW firewall…"
ufw --force reset >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw allow "${APP_PORT}/tcp" comment "ai-doc-search frontend" >/dev/null
ufw --force enable >/dev/null
ok "UFW: deny incoming, allow SSH + ${APP_PORT}/tcp"

# ── 3. Docker Engine + Compose plugin ─────────────────────────────────────────
if ! command -v docker >/dev/null 2>&1; then
  say "Installing Docker Engine + Compose plugin…"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
    | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg

  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
     https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    | tee /etc/apt/sources.list.d/docker.list >/dev/null

  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
  usermod -aG docker "$APP_USER" || true
  ok "Docker installed: $(docker --version)"
else
  ok "Docker already installed: $(docker --version)"
fi

# ── 4. clone or update repo ───────────────────────────────────────────────────
if [[ -d "$APP_DIR/.git" ]]; then
  say "Repo already cloned — fetching latest $REPO_BRANCH…"
  git -C "$APP_DIR" fetch --quiet origin "$REPO_BRANCH"
  git -C "$APP_DIR" checkout --quiet "$REPO_BRANCH"
  git -C "$APP_DIR" reset --hard --quiet "origin/$REPO_BRANCH"
else
  say "Cloning $REPO_URL into $APP_DIR…"
  git clone --quiet --branch "$REPO_BRANCH" --depth 50 "$REPO_URL" "$APP_DIR"
fi
chown -R "$APP_USER":"$APP_USER" "$APP_DIR"
ok "Repo @ $(git -C "$APP_DIR" rev-parse --short HEAD)"

# ── 5. .env — generate a production .env if not present ───────────────────────
ENV_FILE="$APP_DIR/backend/.env"
ENV_EXAMPLE="$APP_DIR/backend/production.env.example"

if [[ -f "$ENV_FILE" ]]; then
  warn "backend/.env already exists — leaving in place."
else
  if [[ ! -f "$ENV_EXAMPLE" ]]; then
    die "Missing $ENV_EXAMPLE — pull latest main."
  fi
  say "Generating backend/.env from production template…"
  JWT_SECRET=$(openssl rand -hex 32)
  PUBLIC_IP=$(curl -fsSL https://api.ipify.org || echo "REPLACE_ME")
  sed \
    -e "s|__JWT_SECRET__|$JWT_SECRET|" \
    -e "s|__PUBLIC_IP__|$PUBLIC_IP|g" \
    "$ENV_EXAMPLE" > "$ENV_FILE"
  chown "$APP_USER":"$APP_USER" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  ok "backend/.env created (JWT_SECRET regenerated; PUBLIC_IP=$PUBLIC_IP)"
  echo
  warn "Open $ENV_FILE and set: GROQ_API_KEY, RESEND_API_KEY, ADMIN_EMAILS"
  warn "Then re-run: cd $APP_DIR && sudo docker compose up -d --build"
  echo
fi

# ── 5b. repo-root .env — Postgres credentials for docker compose ──────────────
ROOT_ENV_FILE="$APP_DIR/.env"
if [[ -f "$ROOT_ENV_FILE" ]] && grep -q '^POSTGRES_PASSWORD=' "$ROOT_ENV_FILE"; then
  warn "Repo-root .env with POSTGRES_PASSWORD already exists — leaving in place."
else
  say "Generating repo-root .env with a strong Postgres password…"
  POSTGRES_PASSWORD=$(openssl rand -hex 24)
  {
    echo "POSTGRES_USER=rag"
    echo "POSTGRES_PASSWORD=$POSTGRES_PASSWORD"
    echo "POSTGRES_DB=rag"
  } >> "$ROOT_ENV_FILE"
  chown "$APP_USER":"$APP_USER" "$ROOT_ENV_FILE"
  chmod 600 "$ROOT_ENV_FILE"
  ok "Repo-root .env created (POSTGRES_PASSWORD regenerated)"
fi

# ── 6. docker compose up (with prod override) ─────────────────────────────────
cd "$APP_DIR"
COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.prod.yml)
say "Building images (first run can take 10–15 min on ARM CPU)…"
docker compose "${COMPOSE_FILES[@]}" pull --quiet || true
docker compose "${COMPOSE_FILES[@]}" up -d --build

# ── 7. wait for backend health (via the Nginx proxy — :8000 is not public) ────
say "Waiting for /api/health to go green (through frontend proxy)…"
for i in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then
    ok  "Backend healthy after ${i}× 5s"
    break
  fi
  sleep 5
  [[ $i -eq 60 ]] && warn "Backend still not healthy after 5 min — check: docker compose logs backend"
done

echo
ok "Deployment complete."
echo
echo "Public IP:  $(curl -fsSL https://api.ipify.org || echo 'unknown')"
echo "App URL:    http://$(curl -fsSL https://api.ipify.org || echo '<vm-ip>'):${APP_PORT}"
echo "Health:     curl http://localhost:${APP_PORT}/api/health"
echo
echo "Logs:       cd $APP_DIR && docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f backend worker"
echo "Stop:       cd $APP_DIR && docker compose -f docker-compose.yml -f docker-compose.prod.yml down"
echo "Update:     cd $APP_DIR && git pull && docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build"
echo
warn "Make sure Oracle Security List allows ingress on TCP ${APP_PORT} from 0.0.0.0/0"
warn "(VCN → Subnet → Default Security List → Add Ingress Rule)"
