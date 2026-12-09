-- MV-5 trusted, MV-18 per-target drift interval.
ALTER TABLE targets ADD COLUMN trusted BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE targets ADD COLUMN drift_interval_secs INT NOT NULL DEFAULT 900;

-- MV-9: operators listed here may apply to the target; admins always may.
CREATE TABLE target_appliers (
    target_id BIGINT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (target_id, user_id)
);

-- MV-15: run log lines, appended while a plan builds / applies.
ALTER TABLE plans ADD COLUMN log TEXT NOT NULL DEFAULT '';
