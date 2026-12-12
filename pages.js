/**
 * HTML pages whose contents depend on a real result.
 * Static files were claiming every authorization succeeded.
 */

const AUTH_ERRORS = {
  access_denied: 'You declined Spotify authorization. Nothing was saved.',
  oauth_failed: 'Spotify authorization did not complete. Nothing was saved.',
  dev_mode_cap: 'Spotify blocked this account because the app is in development mode. Only the app owner and up to 5 people on the allowlist can use it. Nothing was saved or followed. The artist has to add this Spotify account in the Developer Dashboard, or move the app out of development mode.',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function safeUrl(url, fallback) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    return fallback;
  }
  return fallback;
}

function publicBaseUrl() {
  const fallback = 'https://jukethemovement.com';
  try {
    const parsed = new URL(String(process.env.PUBLIC_BASE_URL || fallback).trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.origin;
  } catch {
    return fallback;
  }
  return fallback;
}

function authErrorMessage(code) {
  if (!code) return '';
  return AUTH_ERRORS[String(code)] || 'Authorization failed. Nothing was saved. Please try again.';
}

function renderLanding(template, code) {
  const message = authErrorMessage(code);
  return String(template)
    .replace('__AUTH_ERROR_CLASS__', message ? '' : 'is-hidden')
    .replace('__AUTH_ERROR_TEXT__', escapeHtml(message));
}

function pageHead({ title, description, path }) {
  const base = publicBaseUrl();
  const url = `${base}${path.startsWith('/') ? path : `/${path}`}`;
  const safeTitle = escapeHtml(title);
  const desc = escapeHtml(description);
  return `  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <meta name="description" content="${desc}">
  <meta name="theme-color" content="#0a0a0a">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <meta property="og:title" content="${safeTitle}">
  <meta property="og:description" content="${desc}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escapeHtml(url)}">
  <meta property="og:image" content="${escapeHtml(base)}/og.png">
  <meta property="og:image:alt" content="Juke The Movement">
  <meta name="twitter:card" content="summary">
  <link rel="stylesheet" href="/css/style.css">`;
}

function publicSite() {
  return {
    appStoreUrl: safeUrl(
      process.env.APP_STORE_URL,
      'https://apps.apple.com/us/app/juke-the-movement/id6741298697',
    ),
    playStoreUrl: safeUrl(
      process.env.PLAY_STORE_URL,
      'https://play.google.com/store/apps/details?id=com.jukethemovement',
    ),
    websiteUrl: safeUrl(process.env.WEBSITE_URL, 'https://jukethemovement.com'),
    shopUrl: safeUrl(process.env.SHOP_URL, 'https://shoponlythefinest.com'),
    membershipUrl: safeUrl(process.env.MEMBERSHIP_URL, 'https://jukethemovement.com'),
    instagramUrl: safeUrl(process.env.INSTAGRAM_URL, 'https://www.instagram.com/jukethemovement'),
    tiktokUrl: safeUrl(process.env.TIKTOK_URL, 'https://www.tiktok.com/@jukethemovement'),
    youtubeUrl: safeUrl(process.env.YOUTUBE_URL, 'https://www.youtube.com/@jukethemovement'),
  };
}

function layout(title, body, options = {}) {
  const description = options.description || title;
  const path = options.path || '/';
  const robots = options.robots
    ? `  <meta name="robots" content="${escapeHtml(options.robots)}">\n`
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
${pageHead({ title, description, path })}
${robots}</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<main id="main">
${body}
</main>
</body>
</html>`;
}

function siteCards(site) {
  return `
    <div class="funnel-grid">
      <a href="${escapeHtml(site.websiteUrl)}" class="funnel-card" target="_blank" rel="noopener">
        <h3>Official Website</h3>
        <p>jukethemovement.com</p>
      </a>
      <a href="${escapeHtml(site.appStoreUrl)}" class="funnel-card" target="_blank" rel="noopener">
        <h3>Download for iOS</h3>
        <p>App Store</p>
      </a>
      <a href="${escapeHtml(site.playStoreUrl)}" class="funnel-card" target="_blank" rel="noopener">
        <h3>Download for Android</h3>
        <p>Google Play</p>
      </a>
      <a href="${escapeHtml(site.membershipUrl)}" class="funnel-card" target="_blank" rel="noopener">
        <h3>Join Membership</h3>
        <p>Locked In $14.99 · The Movement $24.99 · Premium $50 · Elite $100</p>
      </a>
      <a href="${escapeHtml(site.shopUrl)}" class="funnel-card" target="_blank" rel="noopener">
        <h3>Shop Only The Finest</h3>
        <p>shoponlythefinest.com</p>
      </a>
    </div>
    <div class="social-row">
      <a href="${escapeHtml(site.instagramUrl)}" target="_blank" rel="noopener" class="social-link">Instagram</a>
      <a href="${escapeHtml(site.tiktokUrl)}" target="_blank" rel="noopener" class="social-link">TikTok</a>
      <a href="${escapeHtml(site.youtubeUrl)}" target="_blank" rel="noopener" class="social-link">YouTube</a>
    </div>`;
}

function renderSuccess({ follow, saved, failed, save }) {
  const known = follow === 'ok' || follow === 'failed' || save === 'ok' || save === 'error';
  let title = 'No authorization result';
  let message = 'This page does not mean your library was updated. Start from the pre-save page and authorize Spotify.';
  let tone = 'result-bad';

  if (known) {
    const parts = [];
    if (follow === 'ok') parts.push('Spotify confirmed the follow.');
    if (follow === 'failed') parts.push('Spotify did not confirm the follow.');
    if (save === 'error') {
      parts.push('Saving tracks failed before Spotify confirmed a result. Do not assume your library was updated.');
    } else if (failed > 0) {
      parts.push(`Spotify rejected ${failed} track ${failed === 1 ? 'save' : 'saves'}. ${saved} ${saved === 1 ? 'track was' : 'tracks were'} saved.`);
    } else if (saved > 0) {
      parts.push(`${saved} ${saved === 1 ? 'track was' : 'tracks were'} saved to your library.`);
    } else {
      parts.push('Spotify returned no tracks to save.');
    }
    const fullSuccess = follow === 'ok' && save === 'ok' && failed === 0 && saved > 0;
    title = fullSuccess ? 'Pre-save complete' : 'Pre-save was not fully completed';
    tone = fullSuccess ? 'result-ok' : 'result-bad';
    if (fullSuccess) {
      parts.push('Future releases are saved until you disconnect.');
    }
    message = parts.join(' ');
  }

  const site = publicSite();
  return layout(title, `
  <div class="hero success-hero">
    <div class="hero-bg"></div>
    <div class="hero-content success-content">
      <h1 class="hero-title ${tone}">${escapeHtml(title)}</h1>
      <p class="hero-subtitle success-subtitle">${escapeHtml(message)}</p>
      <p class="hero-note">You can delete the stored Spotify connection at any time.</p>
      <p><a href="/account" class="btn-back">Delete my Spotify data</a></p>
      <div class="success-next">
        <h2>What's next</h2>
        ${siteCards(site)}
        <a href="/" class="btn-back">Back to pre-save page</a>
      </div>
    </div>
  </div>`, { description: message, path: '/success', robots: 'noindex' });
}

function renderAccount({ state, csrf = '' }) {
  const messages = {
    deleted: 'Your Spotify connection and refresh token were deleted. Future auto-saves have stopped. Tracks already in your Spotify library stay there until you remove them.',
    missing: 'No stored connection was found for this Spotify account. Nothing was deleted.',
    sign_in_required: 'Sign in with Spotify to delete your data. Nothing was deleted.',
    delete_failed: 'Deletion failed. Nothing was confirmed. Try again.',
    rate_limited: 'Too many deletion attempts from this network. Wait and try again. Nothing was deleted.',
    csrf: 'The form did not include its security token. Nothing was deleted.',
  };
  const banner = messages[state]
    ? `<p class="hero-subtitle ${state === 'deleted' ? 'result-ok' : 'result-bad'}" role="status">${escapeHtml(messages[state])}</p>`
    : '';

  return layout('Delete your data — Juke The Movement', `
  <div class="hero">
    <div class="hero-bg"></div>
    <div class="hero-content">
      <h1 class="hero-title">Delete your data</h1>
      ${banner}
      <p id="delete-help" class="hero-subtitle">This removes your Spotify user id, display name, save history, and the encrypted refresh token from this server. It stops future auto-saves. It does not remove tracks already saved in the Spotify app. A new authorization does not save email, country, or subscription plan. An older database may still have those fields until the operator clears them.</p>
      <form method="POST" action="/account/delete" class="login-form">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button type="submit" class="btn-primary" aria-describedby="delete-help">Delete my stored Spotify connection</button>
      </form>
      <p class="hero-note">If your session has expired, <a href="/auth/spotify?intent=delete">sign in with Spotify to delete</a>. That sign-in only identifies the account. It does not follow or save tracks.</p>
      <p><a href="/privacy" class="btn-back">Privacy policy</a> · <a href="/" class="btn-back">Pre-save page</a></p>
    </div>
  </div>`, {
    description: 'Delete the Spotify connection stored by the Juke The Movement pre-save site.',
    path: '/account',
    robots: 'noindex',
  });
}

function privacyContactHtml() {
  const email = String(process.env.CONTACT_EMAIL || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`;
  }
  return `<strong>TODO for Jamil:</strong> replace this placeholder with the real privacy contact. Until that address is set, the placeholder is <a href="mailto:privacy-todo@example.com">privacy-todo@example.com</a>.`;
}

function saveEventRetentionDays() {
  const raw = String(process.env.SAVE_EVENT_RETENTION_DAYS || '').trim();
  if (!raw || raw === '0' || !/^\d+$/.test(raw)) return 0;
  return Number(raw);
}

function renderPrivacy() {
  const days = saveEventRetentionDays();
  const retention = days
    ? `We keep your Spotify user id, display name, and refresh token until you delete them. Save history older than ${days} days is removed on the daily job. That cleanup does not delete your connection or your refresh token. Catalogue rows for the artist's public tracks can remain, because they are not your account. Deleting your account removes the rest of your save history immediately.`
    : 'We keep the Spotify user id, display name, refresh token, and save history until you delete them. Save history is not removed on a timer unless the operator sets SAVE_EVENT_RETENTION_DAYS. Catalogue rows for the artist\'s public tracks can remain, because they are not your account. Deletion removes your save history with your account.';
  return layout('Privacy — Juke The Movement', `
  <div class="hero">
    <div class="hero-bg"></div>
    <div class="hero-content">
      <h1 class="hero-title">Privacy policy</h1>
      <p class="hero-subtitle">This policy covers the Juke The Movement Spotify pre-save site. It is not the privacy policy for a separate iOS or Android app unless that app sends you here.</p>

      <h2 class="section-title">What we collect</h2>
      <p class="section-desc">When you authorize Spotify, we store your Spotify user id, your display name, and a refresh token. The refresh token is encrypted before it is written down. We store a save history for this artist's tracks: the track id, the time, and whether Spotify accepted the save. We set a short-lived cookie during Spotify sign-in, and a random session cookie so you can delete this data later. The session cookie is stored as a hash. Delete and dashboard forms also set a security-token cookie that has to match a hidden field, so another site cannot submit those forms. We do not request or save your email address, country, or subscription plan on a new authorization. An older database may still contain them until the operator clears them. We do not store your password or payment details. Rate-limit counters stay in memory on the server and are not a database of fans.</p>

      <h2 class="section-title">Why</h2>
      <p class="section-desc">We use the refresh token to follow the artist, save the current catalogue when you authorize, and save later releases until you delete the connection. Spotify receives the authorization because you approve it on Spotify's site. We do not sell this data and we do not give it to advertisers.</p>

      <h2 class="section-title">Retention</h2>
      <p class="section-desc">${retention} Server logs are for fixing failed saves. They can include a Spotify user id. They do not include refresh tokens, access tokens, the dashboard token, or the encryption key. This policy does not set a separate retention period for whatever log files the host already keeps.</p>

      <h2 class="section-title">Deletion</h2>
      <p class="section-desc"><a href="/account">Delete your stored Spotify connection</a>. That removes the Spotify user id, display name, encrypted refresh token, session, and save history from this server, and it stops future auto-saves. If you are not signed in, that page sends you through Spotify only to prove which account to delete. That sign-in does not follow or save tracks. Tracks already added to your Spotify library remain until you remove them in Spotify.</p>

      <h2 class="section-title">Contact</h2>
      <p class="section-desc">${privacyContactHtml()}</p>

      <p><a href="/" class="btn-back">Back to pre-save page</a></p>
    </div>
  </div>`, {
    description: 'What the Juke The Movement pre-save site stores, how long it keeps it, and how to delete it.',
    path: '/privacy',
  });
}

function renderNotice({ title, message }) {
  return layout(title, `
  <div class="hero">
    <div class="hero-bg"></div>
    <div class="hero-content">
      <h1 class="hero-title">${escapeHtml(title)}</h1>
      <p class="hero-subtitle" role="alert">${escapeHtml(message)}</p>
      <p><a href="/" class="btn-back">Back to pre-save page</a></p>
    </div>
  </div>`, { description: message, robots: 'noindex' });
}

function renderDashboardLogin({ rejected = false, limited = false, csrfRejected = false, csrf = '' } = {}) {
  const banner = csrfRejected
    ? '<p id="login-error" class="auth-error" role="alert">The sign-in form did not include its security token. The dashboard was not opened.</p>'
    : limited
      ? '<p id="login-error" class="auth-error" role="alert">Too many sign-in attempts. Wait and try again. The dashboard was not opened.</p>'
      : rejected
        ? '<p id="login-error" class="auth-error" role="alert">That token was rejected. The dashboard was not opened.</p>'
        : '';
  return layout('Dashboard sign-in', `
  <div class="login-card">
    <h1 class="dashboard-title">Dashboard</h1>
    <p class="dashboard-subtitle">Enter the dashboard token. Fan names are not shown on a public page.</p>
    ${banner}
    <form method="POST" action="/dashboard/login" class="login-form">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <label for="token">Dashboard token</label>
      <input id="token" name="token" type="password" autocomplete="off" required${banner ? ' aria-describedby="login-error"' : ''}>
      <button type="submit" class="btn-primary">Open dashboard</button>
    </form>
  </div>`, {
    description: 'Private dashboard sign-in.',
    path: '/dashboard',
    robots: 'noindex',
  });
}

function renderDashboardDisabled() {
  return layout('Dashboard unavailable', `
  <div class="login-card">
    <h1 class="dashboard-title">Dashboard unavailable</h1>
    <p class="dashboard-subtitle">DASHBOARD_TOKEN is not set, so this page stays closed.</p>
  </div>`, { robots: 'noindex', path: '/dashboard' });
}

module.exports = {
  escapeHtml,
  publicSite,
  authErrorMessage,
  renderLanding,
  renderSuccess,
  renderAccount,
  renderPrivacy,
  renderNotice,
  renderDashboardLogin,
  renderDashboardDisabled,
};
