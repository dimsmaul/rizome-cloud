CREATE TABLE users (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','operator','viewer')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE projects (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    repo_url TEXT NOT NULL,
    branch TEXT NOT NULL,
    path TEXT NOT NULL DEFAULT '',
    token_enc TEXT,
    commit TEXT,
    synced_at TIMESTAMPTZ,
    sync_error JSONB,
    postgres INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE targets (
    id BIGSERIAL PRIMARY KEY,
    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    environment TEXT NOT NULL DEFAULT '',
    url_enc TEXT NOT NULL,
    profile TEXT NOT NULL DEFAULT '',
    require_approval BOOLEAN NOT NULL DEFAULT false,
    allow_force BOOLEAN NOT NULL DEFAULT false,
    status JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, name)
);

CREATE TABLE plans (
    id BIGSERIAL PRIMARY KEY,
    target_id BIGINT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    "to" TEXT NOT NULL DEFAULT '',
    commit TEXT,
    status TEXT NOT NULL,
    created_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    approved_by BIGINT REFERENCES users(id),
    approved_at TIMESTAMPTZ,
    approved_hazards JSONB,
    applied_at TIMESTAMPTZ,
    errors JSONB NOT NULL DEFAULT '[]',
    result JSONB,
    apply_result JSONB
);

CREATE TABLE audit (
    id BIGSERIAL PRIMARY KEY,
    at TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_id BIGINT REFERENCES users(id),
    user_email TEXT,
    action TEXT NOT NULL,
    project_id BIGINT,
    target_id BIGINT,
    detail JSONB NOT NULL DEFAULT '{}'
);

-- MV-22: append-only.
CREATE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit is append-only'; END $$;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE ON audit
    FOR EACH ROW EXECUTE FUNCTION audit_append_only();
