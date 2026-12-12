const { test, expect } = require('@playwright/test');

const pages = [
  '/',
  '/success',
  '/success?follow=ok&save=ok&saved=1&failed=0',
  '/privacy',
  '/account',
  '/?auth_error=dev_mode_cap',
];

function watchCsp(page) {
  const violations = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (/content security policy|refused to (load|execute|apply|connect|frame)/i.test(text)) {
      violations.push(text);
    }
  });
  page.on('pageerror', (err) => {
    if (/content security policy/i.test(String(err))) violations.push(String(err));
  });
  return violations;
}

async function blockSpotify(page) {
  await page.route(/spotify\.com/, () => {
    throw new Error('this suite must not call Spotify');
  });
}

test.describe('production CSP', () => {
  test('loads the public pages without a policy violation', async ({ page }) => {
    const violations = watchCsp(page);
    await blockSpotify(page);
    for (const path of pages) {
      const response = await page.goto(path);
      expect(response.status(), path).toBeLessThan(400);
      const policy = response.headers()['content-security-policy'] || '';
      expect(policy).toContain("form-action 'self'");
      expect(policy).toContain('upgrade-insecure-requests');
      expect(policy).not.toContain('unsafe-inline');
    }
    await expect(page.getByText('development mode')).toBeVisible();
    expect(violations).toEqual([]);
  });

  test('delete form posts with its security token and does not call Spotify', async ({ page }) => {
    const violations = watchCsp(page);
    await blockSpotify(page);
    await page.goto('/account');
    await page.getByRole('button', { name: 'Delete my stored Spotify connection' }).click();
    await expect(page).toHaveURL(/sign_in_required/);
    await expect(page.getByText('Nothing was deleted')).toBeVisible();
    expect(violations).toEqual([]);
  });

  test('dashboard login uses the security token and then opens', async ({ page }) => {
    const violations = watchCsp(page);
    await blockSpotify(page);
    await page.goto('/dashboard');
    await page.getByLabel('Dashboard token').fill('wrong-token-value');
    await page.getByRole('button', { name: 'Open dashboard' }).click();
    await expect(page.getByText('That token was rejected')).toBeVisible();
    await page.getByLabel('Dashboard token').fill('e2e-dashboard-token');
    await page.getByRole('button', { name: 'Open dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'Accelerator Dashboard' })).toBeVisible();
    await expect(page.getByText('Popularity is not collected')).toBeVisible();
    expect(violations).toEqual([]);
  });

  test('pre-save link redirects to the Spotify authorize URL', async ({ page, request }) => {
    const violations = watchCsp(page);
    await blockSpotify(page);
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Follow + Pre-Save on Spotify' })).toHaveAttribute('href', '/auth/spotify');
    const response = await request.get('/auth/spotify', { maxRedirects: 0 });
    expect(response.status()).toBe(302);
    const location = response.headers().location || '';
    expect(location).toMatch(/^https:\/\/accounts\.spotify\.com\/authorize\?/);
    expect(location).toContain('client_id=e2e-client');
    expect(location).toContain('redirect_uri=');
    expect(location).not.toContain('e2e-secret');
    expect(violations).toEqual([]);
  });

  test('a delete without the security token is refused', async ({ request }) => {
    const response = await request.post('/account/delete');
    expect(response.status()).toBe(403);
    expect(await response.text()).toContain('security token');
  });
});
