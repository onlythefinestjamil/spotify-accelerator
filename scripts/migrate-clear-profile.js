#!/usr/bin/env node
/**
 * Clear stored email, country, and subscription plan, and allow a missing
 * refresh token. Copies the database first. Startup does not do this.
 *
 *   npm run migrate:clear-profile
 *   npm run migrate:clear-profile -- --force
 *
 * --force skips the in-use check. The backup is still verified first.
 */
require('dotenv').config();
const { runClearProfile } = require('./legacy-schema');

if (require.main === module) {
  runClearProfile(process.env, process.argv).then((code) => process.exit(code));
}
