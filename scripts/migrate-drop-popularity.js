#!/usr/bin/env node
/**
 * Drop the unused popularity column and snapshot table.
 * Copies the database first. Startup does not do this.
 *
 *   npm run migrate:drop-popularity
 *   npm run migrate:drop-popularity -- --force
 *
 * --force skips the in-use check. The backup is still verified first.
 */
require('dotenv').config();
const { runDropPopularity } = require('./legacy-schema');

if (require.main === module) {
  runDropPopularity(process.env, process.argv).then((code) => process.exit(code));
}
