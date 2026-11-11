-- Run once: npx wrangler d1 execute kimber-sykes-analytics --remote --file=workers/crawler-logger/migrations_0005_sources.sql
-- Row writes: rewrites beacon_views only (a few hundred rows at most).
ALTER TABLE beacon_views ADD COLUMN source TEXT;
ALTER TABLE beacon_views ADD COLUMN ref_host TEXT;
ALTER TABLE beacon_views ADD COLUMN tag TEXT;
