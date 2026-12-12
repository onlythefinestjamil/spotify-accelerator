/**
 * security-headers.js — response headers for the HTML pages and JSON routes.
 * The policy has no unsafe-inline. Page scripts live in /js and styles in /css.
 * HSTS and upgrade-insecure-requests are production only, so local http still loads.
 *
 * form-action 'self' limits HTML form submissions to this origin. The forms
 * that exist are POST /account/delete and POST /dashboard/login. Spotify
 * sign-in is a link to /auth/spotify, which answers with a redirect to
 * accounts.spotify.com. That is a navigation, not a form post, so Chrome does
 * not apply form-action to it. Do not add the Spotify origin unless a form
 * on this site actually posts there.
 */

function contentSecurityPolicy() {
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  if (process.env.NODE_ENV === 'production') directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}

function securityHeaders(_req, res, next) {
  res.setHeader('Content-Security-Policy', contentSecurityPolicy());
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-XSS-Protection', '0');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

module.exports = { securityHeaders, contentSecurityPolicy };
