-- Apply uses the profile the plan was reviewed with, not the target's current one.
ALTER TABLE plans ADD COLUMN profile TEXT NOT NULL DEFAULT '';

-- One apply per target, enforced by the database.
CREATE UNIQUE INDEX plans_one_applying ON plans (target_id) WHERE status = 'applying';

-- MV-19 project badge without re-reading status JSON: nothing needed; computed in projects.rs.
