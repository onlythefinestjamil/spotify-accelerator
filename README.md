# Juke The Movement — Spotify Accelerator Platform

A pre-save and auto-save web app that captures fans' Spotify authorization, follows the artist, and saves current tracks to their library. Later releases are saved until the fan deletes the connection at `/account`. Includes a popularity score monitor that triggers alerts when tracks hit algorithmic thresholds, and a private stream dashboard.

## Features

1. **Pre-Save Landing Page** — Fans authorize Spotify (follow + save all tracks)
2. **OAuth Flow** — Stores encrypted refresh tokens in SQLite; immediately follows + saves
3. **Auto-Save Until Disconnect** — Daily cron checks for new releases and saves them for fans who have not deleted their connection
4. **Popularity Monitor** — Every 6h, pulls popularity scores; alerts when any track hits 20+
5. **Private Dashboard** — Stats for fans, tracks, save events, alerts, and top tracks. Closed unless `DASHBOARD_TOKEN` is set
6. **Funnel to Artist App + Website** — Success page routes to app, shop, memberships, socials

## Tech Stack

- **Node.js + Express** — backend server
- **SQLite** (better-sqlite3) — encrypted token storage
- **Spotify Web API** — OAuth 2.0 authorization code flow with refresh tokens
- **node-cron** — scheduled auto-save + popularity monitoring
- **PM2** — process management on the droplet
- **Nginx + Let's Encrypt** — reverse proxy + SSL

## Setup

### 1. Create Spotify Developer App

Go to [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard):

- **App Name:** Juke The Movement Accelerator
- **App Description:** Pre-save and follow platform for Juke The Movement
- **Website:** https://jukethemovement.com
- **Redirect URIs:**
  - `http://127.0.0.1:3000/callback` (dev)
  - `https://jukethemovement.com/callback` (prod)
- **APIs:** Web API

Copy the **Client ID** and **Client Secret**.

### 2. Local Development

```bash
cd spotify-accelerator
npm install
cp .env.example .env
# Fill in SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, TOKEN_ENCRYPTION_KEY (64 hex chars)
# Optional: DASHBOARD_TOKEN, CRON_TIMEZONE, SPOTIFY_MARKET
npm start
npm test
npm run lint
npm run check
```

Visit http://127.0.0.1:3000. The process exits if `TOKEN_ENCRYPTION_KEY` is missing or not 64 hex characters.

### 3. Generate Encryption Key

```bash
openssl rand -hex 32
```

Put the output in `.env` as `TOKEN_ENCRYPTION_KEY`.

### 4. Deploy to DigitalOcean

```bash
# From local machine
bash deploy/deploy.sh
```

Or manual steps on the droplet:

```bash
# Export DROPLET_IP and SSH_USER first. Do not commit them.
ssh "$SSH_USER@$DROPLET_IP"
git clone https://github.com/onlythefinestjamil/spotify-accelerator.git /opt/spotify-accelerator
cd /opt/spotify-accelerator
npm ci --production
cp .env.example .env
# Edit .env with production credentials
npm install -g pm2
pm2 start ecosystem.config.js --env production
pm2 save
pm2 startup
```

### 5. Nginx + SSL

```bash
apt install nginx certbot python3-certbot-nginx
cp /opt/spotify-accelerator/deploy/nginx.conf /etc/nginx/sites-available/jukethemovement.com
ln -s /etc/nginx/sites-available/jukethemovement.com /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d jukethemovement.com -d www.jukethemovement.com
```

## How It Works

### Pre-Save Flow
1. Fan visits the landing page and clicks "Follow + Pre-Save on Spotify"
2. Spotify OAuth authorization with scopes: `user-library-modify`, `user-follow-modify`, `user-read-private`, `user-read-email`
3. After authorization:
   - Store encrypted refresh token in SQLite
   - Follow Juke The Movement on Spotify
   - Save ALL current tracks to the fan's library
   - Redirect to success page with funnel CTAs

### Auto-Save Until Disconnect
- Daily cron (9:00 in `CRON_TIMEZONE`, default `America/New_York`) fetches Juke tracks from the Spotify API
- Compares against DB — identifies NEW tracks
- For each new track: iterates ALL authorized users, refreshes their token, saves the track
- Records save events for audit

### Popularity Monitor
- Every 6 hours, pulls current popularity scores (0-100) for all Juke tracks
- When any track hits **20+**: creates an alert
- Alert signals it's time to scale Meta ads → push into Discover Weekly + Spotify Radio
- Alerts visible on dashboard + optional webhook (Discord/slack)

### Dashboard
- Private at `/dashboard`. Set `DASHBOARD_TOKEN`. If it is unset, the page stays closed.
- Shows: fan count, track count, save event stats, active alerts
- Top tracks by popularity with visual bars
- Recent pre-saves
- Recent alerts log

## Spotify Developer App

| Field | Value |
|-------|-------|
| App Name | Juke The Movement Accelerator |
| Description | Pre-save and follow platform for Juke The Movement |
| Redirect URIs | `http://127.0.0.1:3000/callback`, `https://jukethemovement.com/callback` |
| Website | https://jukethemovement.com |
| API | Web API |

## Artist Info

- **Spotify:** [open.spotify.com/artist/1dQXIw1Lu5KKCulsfnj0pn](https://open.spotify.com/artist/1dQXIw1Lu5KKCulsfnj0pn)
- **Artist ID:** `1dQXIw1Lu5KKCulsfnj0pn`
- **Distribution:** UnitedMasters
- **Publishing:** ASCAP
- **Website:** [jukethemovement.com](https://jukethemovement.com)
- **Shop:** [shoponlythefinest.com](https://shoponlythefinest.com)

## Compliance

- Authorized under Spotify's Developer Terms of Service
- No fake streams, no bots, no manipulation
- Users explicitly authorize via OAuth — transparent consent
- Refresh tokens encrypted at rest (AES-256-GCM). The process will not start without a 64-character hex `TOKEN_ENCRYPTION_KEY`.
- Fans can delete the stored connection at `/account`. Privacy policy: `/privacy`.
- No data sold or shared with third parties

## License

Proprietary — Juke The Movement / Jamil Mateen Johnson
