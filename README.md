# Rizome Cloud (MVP)

Central control for rizome migrations: projects from Git, encrypted target
connections, status and drift, plan → hazard approval → apply, audit log.
Spec: `../CLOUD-MVP.md`.

- `server/`: Rust (axum + sqlx), calls `rizome-rs` as a library. API under `/api`, serves `web/dist` at `/`.
- `web/`: Bun + Vite + React + shadcn/ui.

## Run with docker compose

```sh
RIZOME_CLOUD_KEY=$(openssl rand -hex 32) docker compose up --build
# http://localhost:8080  admin@rizome.local / admin12345 (change via RIZOME_ADMIN_*)
```

Keep `RIZOME_CLOUD_KEY` safe: it encrypts every stored credential and repo token.
The scratch Postgres runs in the app's network namespace (rizome requires a localhost scratch).

## Image

CI (`.github/workflows/image.yml`) builds one image, server plus web, on a version tag:

```sh
git tag v0.1.0 && git push origin v0.1.0
# → ghcr.io/dimsmaul/rizona-cloud:0.1.0 and :latest
```

It checks out `dimsmaul/rizome-rs` next to this repo at `RIZOME_RS_REF`; bump that SHA when the server needs newer engine code.

## Run locally

```sh
docker run -d --name rizome-cloud-db -e POSTGRES_USER=rizome -e POSTGRES_PASSWORD=rizome \
  -e POSTGRES_DB=rizome_cloud -p 127.0.0.1:5440:5432 postgres:18
cd server && RIZOME_CLOUD_KEY=<64 hex> cargo run    # :8080; scratch = rizome's docker scratch
cd web && bun install && bun run dev                 # proxies /api to :8080
```

| Env | Default |
| --- | --- |
| `DATABASE_URL` | `postgres://rizome:rizome@127.0.0.1:5440/rizome_cloud` |
| `RIZOME_CLOUD_KEY` | required, 64 hex chars |
| `RIZOME_CLOUD_DATA` | `./data` (project checkouts) |
| `RIZOME_CLOUD_WEB` | `./web/dist` |
| `RIZOME_SCRATCH_URL` | empty = rizome starts `rizome-scratch-<major>` in docker |
| `RIZOME_SYNC_INTERVAL` | 300 seconds |
| `RIZOME_ALLOW_LOCAL_REPOS` | unset; `1` allows local repo paths (dev only) |
| `RIZOME_CLOUD_SECURE_COOKIE` | unset; `1` adds `Secure` to the session cookie (set when served over HTTPS) |

Drift is per target (`drift_interval_secs`); the checker loops every 30 s.

## MVP limits

- Status (pending list) ignores the target's profile; plans use it.
- The scratch Postgres is major 18 only; projects on another major need another scratch.
- Apply allow-list (MV-9) is built: each target has an appliers list, and admins may always apply.
- Force (MV-16), pull (MV-17), schema views (MV-3) not built yet.
- Apply stores the final result, no streamed live log.
- Objects added by hand outside declared nodes are not reported as drift (engine reads declared nodes only).
