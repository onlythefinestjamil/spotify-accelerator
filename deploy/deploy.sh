#!/bin/bash
# deploy/deploy.sh — Deploy Spotify Accelerator to DigitalOcean droplet
# Usage: bash deploy/deploy.sh
#
# Prerequisites:
#   - DROPLET_IP and SSH_USER set in the environment (never commit them)
#   - DNS for jukethemovement.com pointing at that host
#   - .env file created on the server at /opt/spotify-accelerator/.env
#   - Spotify Developer app created with redirect URI https://jukethemovement.com/callback

set -e

DROPLET_IP="${DROPLET_IP:?Set DROPLET_IP}"
APP_DIR="/opt/spotify-accelerator"
SSH_USER="${SSH_USER:?Set SSH_USER}"

echo "=== Deploying Spotify Accelerator to DigitalOcean ==="
echo "Target: ${SSH_USER}@${DROPLET_IP}:${APP_DIR}"
echo ""

# 1. Ensure remote directory exists
echo "[1/6] Creating remote directory..."
ssh ${SSH_USER}@${DROPLET_IP} "mkdir -p ${APP_DIR}/logs ${APP_DIR}/data"

# 2. Sync files (exclude .env, node_modules, data)
echo "[2/6] Syncing files via rsync..."
rsync -avz --delete \
  --exclude '.env' \
  --exclude 'node_modules/' \
  --exclude 'data/' \
  --exclude 'logs/' \
  --exclude '.git/' \
  ./ ${SSH_USER}@${DROPLET_IP}:${APP_DIR}/

# 3. Install dependencies
echo "[3/6] Installing dependencies..."
ssh ${SSH_USER}@${DROPLET_IP} "cd ${APP_DIR} && npm ci --production"

# 4. Install PM2 if needed
echo "[4/6] Ensuring PM2 is installed..."
ssh ${SSH_USER}@${DROPLET_IP} "npm install -g pm2 2>/dev/null || true"

# 5. Restart/reload the app
echo "[5/6] Restarting app via PM2..."
ssh ${SSH_USER}@${DROPLET_IP} "cd ${APP_DIR} && pm2 startOrReload ecosystem.config.js --env production"
ssh ${SSH_USER}@${DROPLET_IP} "pm2 save"

# 6. Verify
echo "[6/6] Verifying deployment..."
sleep 3
ssh ${SSH_USER}@${DROPLET_IP} "pm2 status spotify-accelerator"

echo ""
echo "=== Deploy complete ==="
echo "App running at http://${DROPLET_IP}:3000"
echo "Production URL: https://jukethemovement.com (after DNS + nginx + certbot setup)"
echo ""
echo "Next steps:"
echo "  1. Point jukethemovement.com DNS A record to ${DROPLET_IP}"
echo "  2. Install nginx: apt install nginx"
echo "  3. Copy deploy/nginx.conf to /etc/nginx/sites-available/jukethemovement.com"
echo "  4. Run: certbot --nginx -d jukethemovement.com -d www.jukethemovement.com"
echo "  5. Create .env on the droplet with Spotify credentials"
