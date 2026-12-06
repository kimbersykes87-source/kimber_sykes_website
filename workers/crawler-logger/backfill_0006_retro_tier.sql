-- Optional, run once AFTER migrations_0006_tiers.sql.
-- Older rows have no interaction flag, so this approximates the tier from active time only:
-- active time keeps accruing only while there was input in the last 15 seconds, so a view
-- with 15s or more of active time must have had real interaction. Below that we cannot tell,
-- so it is marked uncertain. This exists only so the first tiered report has something to
-- compare against; it is an estimate, not the same rule the live code applies.
UPDATE beacon_views
SET tier = CASE WHEN COALESCE(active_ms, 0) >= 15000 THEN 'human' ELSE 'uncertain' END,
    interacted = CASE WHEN COALESCE(active_ms, 0) >= 15000 THEN 1 ELSE 0 END
WHERE tier IS NULL;
