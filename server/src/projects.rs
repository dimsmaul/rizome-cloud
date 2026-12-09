//! Projects: git-backed rizome projects, synced into data_dir/projects/<id>.

use crate::{audit, bad_request, encrypt, decrypt, engine, err, errors_json, not_found, project_dir, ApiResult, AppState, User};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::process::Command;

#[derive(sqlx::FromRow, Serialize, Clone)]
pub struct ProjectRow {
    pub id: i64,
    pub name: String,
    pub repo_url: String,
    pub branch: String,
    pub path: String,
    pub commit: Option<String>,
    pub commit_subject: Option<String>,
    pub synced_at: Option<DateTime<Utc>>,
    pub sync_error: Option<Value>,
    pub postgres: Option<i32>,
    pub created_at: DateTime<Utc>,
    pub drift_targets: i64,
    pub target_count: i64,
    pub use_github: bool,
}

const COLS: &str = "id, name, repo_url, branch, path, commit, commit_subject, synced_at, sync_error, postgres, created_at, \
    (SELECT count(*) FROM targets t WHERE t.project_id = projects.id AND CASE WHEN jsonb_typeof(t.status->'drift') = 'array' THEN jsonb_array_length(t.status->'drift') ELSE 0 END > 0) AS drift_targets, \
    (SELECT count(*) FROM targets t WHERE t.project_id = projects.id) AS target_count, use_github";

pub async fn load_project(st: &AppState, id: i64) -> ApiResult<ProjectRow> {
    Ok(sqlx::query_as(&format!("SELECT {COLS} FROM projects WHERE id = $1")).bind(id).fetch_one(&st.db).await?)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/projects", get(list).post(create))
        .route("/projects/{id}", get(detail).delete(remove).patch(set_path))
        .route("/projects/{id}/sync", post(sync_handler))
}

fn check_path(p: &str) -> ApiResult<()> {
    if !std::path::Path::new(p).components().all(|c| matches!(c, std::path::Component::Normal(_))) {
        return Err(bad_request("path must be relative and must not contain '..'"));
    }
    Ok(())
}

#[derive(Deserialize)]
struct PathBody {
    path: String,
}

/// Admin: change the project folder, then re-sync. Empty path = auto-detect again.
async fn set_path(State(st): State<AppState>, u: User, Path(id): Path<i64>, Json(b): Json<PathBody>) -> ApiResult<Json<ProjectRow>> {
    u.require("admin")?;
    check_path(&b.path)?;
    let (old,): (String,) = sqlx::query_as("SELECT path FROM projects WHERE id = $1").bind(id).fetch_one(&st.db).await?;
    sqlx::query("UPDATE projects SET path = $2 WHERE id = $1").bind(id).bind(&b.path).execute(&st.db).await?;
    // Schema/meta responses are keyed by commit+path (schema::cache_key); the meta file is rewritten by the sync.
    let _ = tokio::fs::remove_file(meta_path(&st, id)).await;
    audit(&st.db, Some(&u), "project_path_changed", Some(id), None, json!({"old": old, "new": b.path})).await;
    sync_project(&st, id, Some(&u)).await?;
    Ok(Json(load_project(&st, id).await?))
}

/// Relative dirs (sorted, "" = repo root) holding a file named rizome.hcl.
fn find_projects(root: &std::path::Path) -> Vec<String> {
    fn walk(root: &std::path::Path, dir: &std::path::Path, depth: usize, out: &mut Vec<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue }; // does not follow symlinks
            let name = e.file_name().to_string_lossy().to_string();
            if ft.is_file() && name == "rizome.hcl" {
                let rel = dir.strip_prefix(root).unwrap_or(dir);
                out.push(rel.to_string_lossy().to_string());
            } else if ft.is_dir() && depth < 6 && !name.starts_with('.')
                && !matches!(name.as_str(), "node_modules" | "target" | "dist" | "vendor") {
                walk(root, &e.path(), depth + 1, out);
            }
        }
    }
    let mut out = vec![];
    walk(root, root, 0, &mut out);
    out.sort();
    out
}

/// Strips the server checkout path from sync error text (message and fix).
fn scrub_errors(e: Value, checkout: &std::path::Path) -> Value {
    let root = checkout.to_string_lossy();
    let clean = |s: &str| s.replace(&format!("{root}/"), "<repo>/").replace(root.as_ref(), "<repo>/");
    let mut e = e;
    for item in e.as_array_mut().into_iter().flatten() {
        for k in ["message", "fix"] {
            if let Some(s) = item.get(k).and_then(Value::as_str).map(clean) {
                item[k] = json!(s);
            }
        }
    }
    e
}

async fn list(State(st): State<AppState>, _u: User) -> ApiResult<Json<Vec<ProjectRow>>> {
    Ok(Json(sqlx::query_as(&format!("SELECT {COLS} FROM projects ORDER BY name")).fetch_all(&st.db).await?))
}

#[derive(Deserialize)]
struct NewProject {
    name: String,
    repo_url: String,
    branch: String,
    #[serde(default)]
    path: String,
    token: Option<String>,
    #[serde(default)]
    use_github: bool,
}

async fn create(State(st): State<AppState>, u: User, Json(b): Json<NewProject>) -> ApiResult<Json<ProjectRow>> {
    u.require("admin")?;
    if b.name.trim().is_empty() || b.repo_url.trim().is_empty() || b.branch.trim().is_empty() {
        return Err(bad_request("name, repo_url and branch are required"));
    }
    if b.branch.starts_with('-') {
        return Err(bad_request("invalid branch"));
    }
    check_path(&b.path)?;
    let allow_local = std::env::var("RIZOME_ALLOW_LOCAL_REPOS").as_deref() == Ok("1");
    let url_ok = match b.repo_url.strip_prefix("https://") {
        Some(rest) => !rest.split('/').next().unwrap_or("").contains('@'),
        None => allow_local && (b.repo_url.starts_with('/') || b.repo_url.starts_with("file://")),
    };
    if !url_ok {
        return Err(bad_request("repo_url must be an https:// URL without credentials"));
    }
    let tok = b.token.as_deref().filter(|t| !t.is_empty()).map(|t| encrypt(&st.key, t));
    if b.use_github {
        if tok.is_some() {
            return Err(err(StatusCode::BAD_REQUEST, "BAD_REQUEST", "choose GitHub connection or a token, not both"));
        }
        let connected: Option<(i32,)> = sqlx::query_as("SELECT id FROM github_connection").fetch_optional(&st.db).await?;
        if connected.is_none() {
            return Err(err(StatusCode::BAD_REQUEST, "GITHUB_NOT_CONNECTED", "GitHub is not connected; connect it in Settings first"));
        }
    }
    let (id,): (i64,) = sqlx::query_as("INSERT INTO projects (name, repo_url, branch, path, token_enc, use_github) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id")
        .bind(&b.name).bind(&b.repo_url).bind(&b.branch).bind(&b.path).bind(tok).bind(b.use_github)
        .fetch_one(&st.db).await?;
    audit(&st.db, Some(&u), "project_create", Some(id), None,
        json!({"name": b.name, "repo_url": b.repo_url, "branch": b.branch, "path": b.path})).await;
    sync_project(&st, id, Some(&u)).await?;
    Ok(Json(load_project(&st, id).await?))
}

async fn detail(State(st): State<AppState>, _u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let p = load_project(&st, id).await?;
    // profiles/versions are cached at sync time in <id>.meta.json
    let meta: Value = tokio::fs::read(meta_path(&st, id)).await.ok()
        .and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(json!({}));
    let mut v = serde_json::to_value(&p).unwrap_or(json!({}));
    v["profiles"] = meta.get("profiles").cloned().unwrap_or(json!([]));
    v["versions"] = meta.get("versions").cloned().unwrap_or(json!([]));
    Ok(Json(v))
}

async fn sync_handler(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<Json<ProjectRow>> {
    u.require("operator")?;
    load_project(&st, id).await?;
    sync_project(&st, id, Some(&u)).await?;
    Ok(Json(load_project(&st, id).await?))
}

async fn remove(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<StatusCode> {
    u.require("admin")?;
    let n = sqlx::query("DELETE FROM projects WHERE id = $1").bind(id).execute(&st.db).await?.rows_affected();
    if n == 0 {
        return Err(not_found());
    }
    for r in [tokio::fs::remove_dir_all(st.data_dir.join("projects").join(id.to_string())).await,
              tokio::fs::remove_file(meta_path(&st, id)).await] {
        if let Err(e) = r {
            if e.kind() != std::io::ErrorKind::NotFound {
                eprintln!("project {id} cleanup failed: {e}");
            }
        }
    }
    audit(&st.db, Some(&u), "project_delete", Some(id), None, json!({})).await;
    Ok(StatusCode::NO_CONTENT)
}

/// (postgres major, profile names, version names) of the working tree.
async fn inspect(st: &AppState, id: i64, path: &str) -> Result<(i32, Vec<String>, Vec<String>), rizome::model::Errors> {
    engine(st, project_dir(st, id, path), |p| Box::pin(async move {
        let l = p.load(p.working_tree()).await?;
        Ok((p.cfg.major(), l.profiles.keys().cloned().collect(), l.versions.iter().map(|v| v.name.clone()).collect()))
    })).await
}

fn meta_path(st: &AppState, id: i64) -> std::path::PathBuf {
    st.data_dir.join("projects").join(format!("{id}.meta.json"))
}

/// Runs git; the token (if any) is passed only via env as an http.extraHeader, never written to disk.
async fn git(args: &[&str], token: Option<&str>) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.args(args).env("GIT_TERMINAL_PROMPT", "0").kill_on_drop(true);
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        use base64::Engine;
        let b = base64::engine::general_purpose::STANDARD.encode(format!("x-access-token:{t}"));
        cmd.env("GIT_CONFIG_COUNT", "1").env("GIT_CONFIG_KEY_0", "http.extraHeader")
            .env("GIT_CONFIG_VALUE_0", format!("Authorization: Basic {b}"));
    }
    let out = tokio::time::timeout(std::time::Duration::from_secs(120), cmd.output()).await
        .map_err(|_| "git: timed out after 120s".to_string())?
        .map_err(|e| format!("git: {e}"))?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
    }
    let mut msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        msg = msg.replace(t, "***");
    }
    Err(msg)
}

/// Clones or updates the checkout; returns HEAD commit. Errors never contain the token.
async fn git_sync(st: &AppState, id: i64, url: &str, branch: &str, token: Option<&str>) -> Result<String, String> {
    let dir = st.data_dir.join("projects").join(id.to_string());
    let dir_s = dir.to_string_lossy().to_string();
    if dir.join(".git").exists() {
        // legacy checkouts may have a token embedded in origin
        git(&["-C", &dir_s, "remote", "set-url", "origin", url], None).await?;
        git(&["-c", "core.symlinks=false", "-C", &dir_s, "fetch", "--", "origin", branch], token).await?;
        git(&["-c", "core.symlinks=false", "-C", &dir_s, "reset", "--hard", "FETCH_HEAD"], token).await?;
    } else {
        std::fs::create_dir_all(dir.parent().unwrap_or(&dir)).map_err(|e| e.to_string())?;
        git(&["-c", "core.symlinks=false", "clone", "--branch", branch, "--single-branch", "--", url, &dir_s], token).await?;
    }
    git(&["-C", &dir_s, "rev-parse", "HEAD"], token).await
}

/// Syncs one project and records the outcome on its row. Err only for DB/credential failures.
pub async fn sync_project(st: &AppState, id: i64, user: Option<&User>) -> ApiResult<()> {
    let (url, branch, mut path, tok, use_github): (String, String, String, Option<String>, bool) =
        sqlx::query_as("SELECT repo_url, branch, path, token_enc, use_github FROM projects WHERE id = $1").bind(id).fetch_one(&st.db).await?;
    let mut token = match tok { Some(t) => Some(decrypt(&st.key, &t)?), None => None };
    let mut github_missing = false;
    if use_github {
        let conn: Option<(String,)> = sqlx::query_as("SELECT token_enc FROM github_connection").fetch_optional(&st.db).await?;
        match conn {
            Some((enc,)) => token = Some(decrypt(&st.key, &enc)?),
            None => github_missing = true,
        }
    }
    let mut commit: Option<String> = None;
    let mut commit_subject: Option<String> = None;
    let mut postgres: Option<i32> = None;
    let sync_error: Option<Value> = if github_missing {
        Some(json!([{"code": "GITHUB_NOT_CONNECTED", "message": "GitHub is not connected; connect it in Settings or switch the project to a token"}]))
    } else { match git_sync(st, id, &url, &branch, token.as_deref()).await {
        Err(m) => Some(json!([{"code": "GIT", "message": m}])),
        Ok(c) => {
            commit = Some(c);
            let root = st.data_dir.join("projects").join(id.to_string()).to_string_lossy().to_string();
            commit_subject = git(&["-C", &root, "log", "-1", "--format=%s"], None).await.ok();
            let mut stop: Option<Value> = None;
            if path.is_empty() {
                let found = find_projects(std::path::Path::new(&root));
                match found.len() {
                    0 => stop = Some(json!([{"code": "NO_PROJECT", "message": "no rizome.hcl in this repository",
                        "fix": "add one with rizome init, or set the project folder", "pos": {}}])),
                    1 => {
                        path = found[0].clone();
                        sqlx::query("UPDATE projects SET path = $2 WHERE id = $1").bind(id).bind(&path).execute(&st.db).await?;
                        audit(&st.db, user, "project_path_detected", Some(id), None, json!({"path": path})).await;
                    }
                    n => stop = Some(json!([{"code": "MULTIPLE_PROJECTS", "message": format!("found {n} rizome.hcl files; choose the project folder"),
                        "candidates": found, "pos": {}}])),
                }
            }
            if stop.is_some() { stop } else {
                match inspect(st, id, &path).await {
                    Ok((major, profiles, versions)) => {
                        postgres = Some(major);
                        let _ = tokio::fs::write(meta_path(st, id), json!({"profiles": profiles, "versions": versions}).to_string()).await;
                        None
                    }
                    Err(e) => Some(errors_json(&e)),
                }
            }
        }
    } };
    // The one place every stored sync error passes through: no server paths.
    let sync_error = sync_error.map(|e| scrub_errors(e, &st.data_dir.join("projects").join(id.to_string())));
    let ok = sync_error.is_none();
    let (pname, prev_err): (String, Option<Value>) = sqlx::query_as("SELECT name, sync_error FROM projects WHERE id = $1").bind(id).fetch_one(&st.db).await?;
    if let (Some(e), None) = (&sync_error, &prev_err) {
        let body = crate::targets::scrub_text(&url, e[0]["message"].as_str().unwrap_or(""));
        crate::notifications::notify(st, "sync_failed", Some(id), None, None, &format!("Sync failed for {pname}"), &body).await;
    }
    // On git failure keep the previous commit; otherwise record the new one.
    sqlx::query("UPDATE projects SET commit = COALESCE($2, commit), commit_subject = COALESCE($5, commit_subject), synced_at = now(), sync_error = $3, postgres = COALESCE($4, postgres) WHERE id = $1")
        .bind(id).bind(&commit).bind(sync_error).bind(postgres).bind(commit_subject).execute(&st.db).await?;
    audit(&st.db, user, "project_sync", Some(id), None, json!({"commit": commit, "ok": ok})).await;
    Ok(())
}

pub fn spawn_syncer(st: AppState) {
    let secs = std::env::var("RIZOME_SYNC_INTERVAL").ok().and_then(|s| s.parse::<u64>().ok()).filter(|s| *s > 0).unwrap_or(300);
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
            let ids: Vec<(i64,)> = sqlx::query_as("SELECT id FROM projects ORDER BY id").fetch_all(&st.db).await.unwrap_or_default();
            for (id,) in ids {
                if let Err(e) = sync_project(&st, id, None).await {
                    eprintln!("project {id} sync failed: {}", e.message);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_and_scrub() {
        let r = std::env::temp_dir().join(format!("rz-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&r);
        for d in ["db/b", "db/a", "node_modules/x", ".hid", "a/b/c/d/e/f/g"] {
            std::fs::create_dir_all(r.join(d)).unwrap();
            std::fs::write(r.join(d).join("rizome.hcl"), "").unwrap();
        }
        assert_eq!(find_projects(&r), vec!["db/a", "db/b"]);
        std::fs::write(r.join("rizome.hcl"), "").unwrap();
        assert_eq!(find_projects(&r)[0], "");
        let e = scrub_errors(json!([{"message": format!("bad {}/db/x and {}", r.display(), r.display()), "fix": "ok"}]), &r);
        assert_eq!(e[0]["message"], "bad <repo>/db/x and <repo>/");
        std::fs::remove_dir_all(&r).unwrap();
    }
}
