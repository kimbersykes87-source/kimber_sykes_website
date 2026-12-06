-- Run once: npx wrangler d1 execute kimber-sykes-analytics --remote --file=workers/crawler-logger/migrations_0006_tiers.sql
-- Row writes: rewrites beacon_views only (506 rows on 2026-12-06), so a few hundred writes.
ALTER TABLE beacon_views ADD COLUMN interacted INTEGER;
ALTER TABLE beacon_views ADD COLUMN flags TEXT;
ALTER TABLE beacon_views ADD COLUMN tier TEXT;
CREATE INDEX IF NOT EXISTS idx_beacon_views_tier ON beacon_views (tier);
