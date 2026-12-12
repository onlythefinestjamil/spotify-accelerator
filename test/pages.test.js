const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const pages = require('../pages');
const { contentSecurityPolicy } = require('../security-headers');

describe('pages', () => {
  it('escapes HTML and ignores unsafe URLs', () => {
    assert.equal(pages.escapeHtml(`<b>"&'</b>`), '&lt;b&gt;&quot;&amp;&#39;&lt;/b&gt;');
    const previous = process.env.APP_STORE_URL;
    process.env.APP_STORE_URL = 'javascript:alert(1)';
    try {
      const site = pages.publicSite();
      assert.match(site.appStoreUrl, /^https:\/\/apps\.apple\.com/);
      assert.match(site.playStoreUrl, /^https:/);
    } finally {
      if (previous === undefined) delete process.env.APP_STORE_URL;
      else process.env.APP_STORE_URL = previous;
    }
  });

  it('keeps unknown authorization errors generic', () => {
    assert.match(pages.authErrorMessage('dev_mode_cap'), /5 people on the allowlist/);
    assert.match(pages.authErrorMessage('access_denied'), /declined/);
    assert.equal(pages.authErrorMessage('<script>alert(1)</script>').includes('<script>'), false);
    assert.match(pages.authErrorMessage('whatever'), /Nothing was saved/);
    const rendered = pages.renderLanding(
      '<div class="__AUTH_ERROR_CLASS__">__AUTH_ERROR_TEXT__</div>',
      'dev_mode_cap',
    );
    assert.match(rendered, /development mode/);
    assert.equal(rendered.includes('__AUTH_ERROR_TEXT__'), false);
  });

  it('describes collection, retention, deletion, and a placeholder contact', () => {
    const previous = process.env.CONTACT_EMAIL;
    delete process.env.CONTACT_EMAIL;
    try {
      const html = pages.renderPrivacy();
      assert.match(html, /What we collect/);
      assert.match(html, /Retention/);
      assert.match(html, /Deletion/);
      assert.match(html, /Contact/);
      assert.match(html, /TODO for Jamil/);
      assert.match(html, /privacy-todo@example.com/);
      assert.match(html, /Delete your stored Spotify connection/);
      assert.match(html, /og:title/);
      assert.match(html, /rel="icon"/);
      assert.equal(html.includes('refresh token is encrypted'), true);
    } finally {
      if (previous === undefined) delete process.env.CONTACT_EMAIL;
      else process.env.CONTACT_EMAIL = previous;
    }
  });

  it('uses a configured contact address instead of the placeholder', () => {
    const previous = process.env.CONTACT_EMAIL;
    process.env.CONTACT_EMAIL = 'privacy@example.com';
    try {
      const html = pages.renderPrivacy();
      assert.match(html, /privacy@example.com/);
      assert.equal(html.includes('TODO for Jamil'), false);
    } finally {
      if (previous === undefined) delete process.env.CONTACT_EMAIL;
      else process.env.CONTACT_EMAIL = previous;
    }
  });

  it('keeps form posts on this origin', () => {
    const policy = contentSecurityPolicy();
    assert.match(policy, /form-action 'self'/);
    assert.equal(policy.includes('accounts.spotify.com'), false);
    const account = pages.renderAccount({ csrf: 'ab'.repeat(32) });
    const login = pages.renderDashboardLogin({ csrf: 'ab'.repeat(32) });
    assert.match(account, /action="\/account\/delete"/);
    assert.match(login, /action="\/dashboard\/login"/);
    assert.equal(account.includes('action="https://accounts.spotify.com'), false);
    assert.equal(login.includes('action="https://accounts.spotify.com'), false);
  });

  it('styles focus, contrast, and small screens', () => {
    const css = fs.readFileSync(path.join(__dirname, '../public/css/style.css'), 'utf8');
    assert.match(css, /--text-dim2:\s*#8a8a8a/);
    assert.match(css, /button:focus-visible/);
    assert.match(css, /\.section-desc a/);
    assert.match(css, /prefers-reduced-motion/);
    assert.match(css, /\.skip-link/);
    assert.match(css, /max-width:\s*640px/);
    const landing = fs.readFileSync(path.join(__dirname, '../public/landing.html'), 'utf8');
    assert.match(landing, /og:image/);
    assert.match(landing, /href="\/favicon.svg"/);
    assert.match(landing, /Skip to content/);
    assert.equal(fs.existsSync(path.join(__dirname, '../public/og.png')), true);
    assert.equal(fs.existsSync(path.join(__dirname, '../public/favicon.svg')), true);
  });
});