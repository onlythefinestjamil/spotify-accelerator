async function loadDashboard() {
  const failure = document.getElementById('dashboard-error');
  try {
    const [statsResp, tracksResp, alertsResp] = await Promise.all([
      fetch('/api/stats').then((response) => response.json()),
      fetch('/api/tracks').then((response) => response.json()),
      fetch('/api/alerts').then((response) => response.json()),
    ]);

    if (statsResp.success === true) {
      document.getElementById('stat-users').textContent = statsResp.userCount;
      document.getElementById('stat-tracks').textContent = statsResp.trackCount;
      document.getElementById('stat-events').textContent = statsResp.saves.total;
      document.getElementById('stat-events-breakdown').textContent =
        'Saved ' + statsResp.saves.succeeded + '. Pending ' + statsResp.saves.pending + '. Failed ' + statsResp.saves.failed + '.';
      document.getElementById('stat-alerts').textContent = statsResp.alertCount;
      if (statsResp.alertCount > 0) {
        document.querySelector('.alert-card').classList.add('alert-active');
      }
    }

    if (tracksResp.success === true) {
      const tracks = tracksResp.tracks || [];
      const tbody = document.getElementById('tracks-body');
      tbody.replaceChildren();
      if (tracks.length === 0) {
        tbody.innerHTML = '<tr><td colspan="3" class="loading-cell">No tracks yet</td></tr>';
      } else {
        for (const track of tracks.slice(0, 15)) {
          const row = document.createElement('tr');
          row.innerHTML = `
            <td>${escapeHtml(track.track_name)}</td>
            <td>${escapeHtml(track.release_date || '—')}</td>
            <td>${escapeHtml(formatDuration(track.duration_ms))}</td>
          `;
          tbody.appendChild(row);
        }
      }
    }

    const alertsContainer = document.getElementById('alerts-container');
    if (alertsResp.success === true && alertsResp.alerts.length > 0) {
      alertsContainer.replaceChildren();
      for (const alert of alertsResp.alerts.slice(0, 10)) {
        const div = document.createElement('div');
        div.className = 'alert-item';
        div.innerHTML = `
          <div class="alert-type">${escapeHtml(alert.alert_type)}</div>
          <div class="alert-msg">${escapeHtml(alert.message)}</div>
          <div class="alert-time">${escapeHtml(alert.triggered_at)}</div>
        `;
        alertsContainer.appendChild(div);
      }
    } else {
      alertsContainer.innerHTML = '<p class="loading-cell">No alerts yet</p>';
    }

    if (statsResp.success === true && statsResp.recentUsers) {
      const ubody = document.getElementById('users-body');
      ubody.replaceChildren();
      if (statsResp.recentUsers.length === 0) {
        ubody.innerHTML = '<tr><td colspan="2" class="loading-cell">No fans yet</td></tr>';
      } else {
        for (const user of statsResp.recentUsers) {
          const row = document.createElement('tr');
          row.innerHTML = `
            <td>${escapeHtml(user.display_name || '—')}</td>
            <td>${escapeHtml(user.created_at || '—')}</td>
          `;
          ubody.appendChild(row);
        }
      }
    }
    if (failure) failure.classList.add('is-hidden');
  } catch {
    if (failure) {
      failure.classList.remove('is-hidden');
      failure.textContent = 'The dashboard could not be loaded.';
    }
  }
}

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = value || '';
  return div.innerHTML;
}

function formatDuration(ms) {
  const n = Number(ms);
  if (!n) return '—';
  const min = Math.floor(n / 60000);
  const sec = Math.floor((n % 60000) / 1000);
  return min + ':' + sec.toString().padStart(2, '0');
}

loadDashboard();
setInterval(loadDashboard, 60000);
