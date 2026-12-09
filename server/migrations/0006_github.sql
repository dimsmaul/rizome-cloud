CREATE TABLE github_connection (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    login TEXT NOT NULL,
    token_enc TEXT NOT NULL,
    scopes TEXT NOT NULL DEFAULT '',
    connected_by BIGINT REFERENCES users(id),
    connected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE github_oauth_states (
    state TEXT PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    expires_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE projects ADD COLUMN use_github BOOLEAN NOT NULL DEFAULT false;
