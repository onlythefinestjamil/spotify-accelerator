#!/usr/bin/env node
/**
 * Drop the unused popularity column and snapshot table.
 * Copies the database first. Startup does not do this.
 *
 *   npm run migrate:drop-popularity
 */
require('dotenv').config();
const { runDropPopularity } = require('./legacy-schema');

if (require.main === module) {
  runDropPopularity().then((code) => process.exit(code));
}
