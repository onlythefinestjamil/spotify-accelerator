/**
 * HTML pages whose contents depend on a real result.
 * Static files were claiming every authorization succeeded.
 */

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

function layout(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
${body}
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
  </div>`);
}

function renderAccount({ state }) {
  const messages = {
    deleted: 'Your Spotify connection and refresh token were deleted. Future auto-saves have stopped. Tracks already in your Spotify library stay there until you remove them.',
    missing: 'No stored connection was found for this Spotify account. Nothing was deleted.',
    sign_in_required: 'Sign in with Spotify to delete your data. Nothing was deleted.',
    delete_failed: 'Deletion failed. Nothing was confirmed. Try again.',
  };
  const banner = messages[state]
    ? `<p class="hero-subtitle ${state === 'deleted' ? 'result-ok' : 'result-bad'}">${escapeHtml(messages[state])}</p>`
    : '';

  return layout('Delete your data — Juke The Movement', `
  <div class="hero">
    <div class="hero-bg"></div>
    <div class="hero-content">
      <h1 class="hero-title">Delete your data</h1>
      ${banner}
      <p class="hero-subtitle">This removes your Spotify user id, display name, save history, and the encrypted refresh token from this server. It stops future auto-saves. It does not remove tracks already saved in the Spotify app. Email, country, and subscription plan are not stored.</p>
      <form method="POST" action="/account/delete" class="login-form">
        <button type="submit" class="btn-primary">Delete my stored Spotify connection</button>
      </form>
      <p class="hero-note">If your session has expired, <a href="/auth/spotify?intent=delete">sign in with Spotify to delete</a>. That sign-in only identifies the account. It does not follow or save tracks.</p>
      <p><a href="/privacy" class="btn-back">Privacy policy</a> · <a href="/" class="btn-back">Pre-save page</a></p>
    </div>
  </div>`);
}

function renderDashboardLogin({ rejected = false, limited = false } = {}) {
  const banner = limited
    ? '<p class="auth-error">Too many sign-in attempts. Wait and try again. The dashboard was not opened.</p>'
    : rejected
      ? '<p class="auth-error">That token was rejected. The dashboard was not opened.</p>'
      : '';
  return layout('Dashboard sign-in', `
  <div class="login-card">
    <h1 class="dashboard-title">Dashboard</h1>
    <p class="dashboard-subtitle">Enter the dashboard token. Fan names are not shown on a public page.</p>
    ${banner}
    <form method="POST" action="/dashboard/login" class="login-form">
      <label for="token">Dashboard token</label>
      <input id="token" name="token" type="password" autocomplete="off" required>
      <button type="submit" class="btn-primary">Open dashboard</button>
    </form>
  </div>`);
}

function renderDashboardDisabled() {
  return layout('Dashboard unavailable', `
  <div class="login-card">
    <h1 class="dashboard-title">Dashboard unavailable</h1>
    <p class="dashboard-subtitle">DASHBOARD_TOKEN is not set, so this page stays closed.</p>
  </div>`);
}

module.exports = {
  escapeHtml,
  publicSite,
  renderSuccess,
  renderAccount,
  renderDashboardLogin,
  renderDashboardDisabled,
};
