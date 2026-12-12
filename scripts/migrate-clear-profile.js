#!/usr/bin/env node
/**
 * Clear stored email, country, and subscription plan, and allow a missing
 * refresh token. Copies the database first. Startup does not do this.
 *
 *   npm run migrate:clear-profile
 */
require('dotenv').config();
const { runClearProfile } = require('./legacy-schema');

if (require.main === module) {
  runClearProfile().then((code) => process.exit(code));
}
