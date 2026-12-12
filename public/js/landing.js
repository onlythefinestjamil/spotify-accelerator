function setHref(id, url) {
  if (!url) return;
  const el = document.getElementById(id);
  if (el) el.href = url;
}

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = value || '';
  return div.innerHTML;
}

fetch('/api/site').then((response) => response.json()).then((site) => {
  setHref('app-store-link', site.appStoreUrl);
  setHref('play-store-link', site.playStoreUrl);
  setHref('website-link', site.websiteUrl);
  setHref('membership-link', site.membershipUrl);
  setHref('shop-link', site.shopUrl);
  setHref('instagram-link', site.instagramUrl);
  setHref('tiktok-link', site.tiktokUrl);
  setHref('youtube-link', site.youtubeUrl);
}).catch(() => {});

async function loadTracks() {
  const loading = document.getElementById('tracks-loading');
  try {
    const response = await fetch('/api/tracks');
    const data = await response.json();
    const tracks = data.tracks || [];

    if (tracks.length === 0) {
      loading.textContent = 'Tracks will appear here once the first fan authorizes.';
      return;
    }

    loading.classList.add('is-hidden');
    const grid = document.getElementById('tracks-grid');
    grid.classList.remove('is-hidden');

    for (const track of tracks.slice(0, 12)) {
      const card = document.createElement('li');
      card.className = 'track-card';
      card.innerHTML = `
        <div class="track-name">${escapeHtml(track.track_name)}</div>
        <div class="track-meta">
          <span>${escapeHtml(track.release_date || '')}</span>
        </div>
      `;
      grid.appendChild(card);
    }
  } catch {
    loading.textContent = 'Connect Spotify to see the full catalogue.';
  }
}

loadTracks();
