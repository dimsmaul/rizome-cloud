use crate::{audit, bad_request, decrypt, encrypt, engine, errors_json, not_found, project_dir, ApiResult, AppState, User};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use std::time::Duration;

const COLS: &str = "id, project_id, name, environment, profile, require_approval, allow_force, trusted, drift_interval_secs, status, created_at";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/projects/{id}/targets", get(list).post(create))
        .route("/targets/{id}", get(show).patch(update).delete(remove))
        .route("/targets/{id}/test", post(test))
        .route("/targets/{id}/refresh", post(refresh))
        .route("/targets/{id}/appliers", axum::routing::put(set_appliers))
}

/// Target JSON with last_apply, drift/pending counts and appliers (never the url).
async fn to_json(st: &AppState, r: &sqlx::postgres::PgRow) -> ApiResult<Value> {
    let id: i64 = r.get("id");
    let status = r.get::<Option<Value>, _>("status");
    let count = |k: &str| status.as_ref().and_then(|s| s[k].as_array()).map_or(0, |a| a.len());
    let last: Option<(i64, chrono::DateTime<chrono::Utc>, String, Option<String>)> = sqlx::query_as(
        "SELECT p.id, p.applied_at, p.status, u.email FROM plans p LEFT JOIN users u ON u.id = p.created_by WHERE p.target_id = $1 AND p.applied_at IS NOT NULL ORDER BY p.applied_at DESC, p.id DESC LIMIT 1",
    ).bind(id).fetch_optional(&st.db).await?;
    let appliers: Vec<(i64, String)> = sqlx::query_as(
        "SELECT u.id, u.email FROM target_appliers a JOIN users u ON u.id = a.user_id WHERE a.target_id = $1 ORDER BY u.email",
    ).bind(id).fetch_all(&st.db).await?;
    Ok(json!({
        "id": id,
        "project_id": r.get::<i64, _>("project_id"),
        "name": r.get::<String, _>("name"),
        "environment": r.get::<String, _>("environment"),
        "profile": r.get::<String, _>("profile"),
        "require_approval": r.get::<bool, _>("require_approval"),
        "allow_force": r.get::<bool, _>("allow_force"),
        "trusted": r.get::<bool, _>("trusted"),
        "drift_interval_secs": r.get::<i32, _>("drift_interval_secs"),
        "created_at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at"),
        "drift_count": count("drift"),
        "pending_count": count("pending"),
        "last_apply": last.map(|(plan_id, at, applied, by)| json!({"plan_id": plan_id, "at": at, "applied": applied == "applied", "by": by})),
        "appliers": appliers.into_iter().map(|(id, email)| json!({"id": id, "email": email})).collect::<Vec<_>>(),
        "status": status,
    }))
}

/// admin: always; operator: only if listed in target_appliers; viewer: never.
pub async fn may_apply(st: &AppState, user: &User, target_id: i64) -> ApiResult<bool> {
    Ok(match user.role.as_str() {
        "admin" => true,
        "operator" => sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM target_appliers WHERE target_id = $1 AND user_id = $2)")
            .bind(target_id).bind(user.id).fetch_one(&st.db).await?,
        _ => false,
    })
}

#[derive(Deserialize)]
struct Appliers {
    user_ids: Vec<i64>,
}

async fn set_appliers(State(st): State<AppState>, u: User, Path(id): Path<i64>, Json(b): Json<Appliers>) -> ApiResult<Json<Value>> {
    u.require("admin")?;
    let pid: i64 = load(&st, id).await?.get("project_id");
    let mut tx = st.db.begin().await?;
    sqlx::query("DELETE FROM target_appliers WHERE target_id = $1").bind(id).execute(&mut *tx).await?;
    // unknown user ids fail the FK -> 500; check first for a clean 400
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE id = ANY($1)").bind(&b.user_ids).fetch_one(&mut *tx).await?;
    if n as usize != b.user_ids.iter().collect::<std::collections::HashSet<_>>().len() { return Err(bad_request("unknown user id")); }
    sqlx::query("INSERT INTO target_appliers (target_id, user_id) SELECT $1, unnest($2::bigint[]) ON CONFLICT DO NOTHING")
        .bind(id).bind(&b.user_ids).execute(&mut *tx).await?;
    tx.commit().await?;
    audit(&st.db, Some(&u), "target_appliers", Some(pid), Some(id), json!({"user_ids": b.user_ids})).await;
    Ok(Json(to_json(&st, &load(&st, id).await?).await?))
}

async fn load(st: &AppState, id: i64) -> ApiResult<sqlx::postgres::PgRow> {
    sqlx::query(&format!("SELECT {COLS} FROM targets WHERE id = $1")).bind(id).fetch_optional(&st.db).await?.ok_or_else(not_found)
}

fn valid_url(u: &str) -> ApiResult<()> {
    if u.starts_with("postgres://") || u.starts_with("postgresql://") { Ok(()) } else { Err(bad_request("url must start with postgres:// or postgresql://")) }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = if b[i] == b'%' { s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) } else { None };
        if let Some(v) = hex {
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Replaces the url, its user:password pair and the password (raw and percent-decoded) in `s` with "***".
pub fn scrub_text(url: &str, s: &str) -> String {
    if url.is_empty() { return s.to_string(); }
    let mut out = s.replace(url, "***");
    let userinfo = url.split_once("://").map(|(_, r)| r.split(['/', '?']).next().unwrap_or("")).and_then(|a| a.rsplit_once('@')).map(|(ui, _)| ui);
    if let Some(ui) = userinfo {
        if ui.contains(':') { out = out.replace(ui, "***"); }
        if let Some((_, p)) = ui.split_once(':').filter(|(_, p)| !p.is_empty()) {
            out = out.replace(p, "***");
            let d = percent_decode(p);
            if !d.is_empty() { out = out.replace(&d, "***"); }
        }
    }
    out
}

/// Drops `target` and scrubs the string fields that can carry error text.
fn scrub_status(url: &str, status: &mut Value) {
    if let Some(o) = status.as_object_mut() { o.remove("target"); }
    let fix =|v: &mut Value| if let Some(s) = v.as_str() { *v = json!(scrub_text(url, s)); };
    fix(&mut status["error"]);
    if let Some(a) = status["errors"].as_array_mut() {
        for e in a { fix(&mut e["message"]); fix(&mut e["fix"]); }
    }
}

async fn list(State(st): State<AppState>, _u: User, Path(pid): Path<i64>) -> ApiResult<Json<Value>> {
    let rows = sqlx::query(&format!("SELECT {COLS} FROM targets WHERE project_id = $1 ORDER BY name")).bind(pid).fetch_all(&st.db).await?;
    let mut out = Vec::new();
    for r in &rows { out.push(to_json(&st, r).await?); }
    Ok(Json(Value::Array(out)))
}

async fn show(State(st): State<AppState>, _u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    Ok(Json(to_json(&st, &load(&st, id).await?).await?))
}

#[derive(Deserialize)]
struct NewTarget {
    name: String,
    #[serde(default)]
    environment: String,
    url: String,
    #[serde(default)]
    profile: String,
    #[serde(default)]
    require_approval: bool,
    #[serde(default)]
    allow_force: bool,
    #[serde(default)]
    trusted: bool,
    drift_interval_secs: Option<i32>,
}

fn valid_interval(v: Option<i32>) -> ApiResult<()> {
    if v.is_some_and(|n| n < 60) { Err(bad_request("drift_interval_secs must be >= 60")) } else { Ok(()) }
}

async fn create(State(st): State<AppState>, u: User, Path(pid): Path<i64>, Json(b): Json<NewTarget>) -> ApiResult<Json<Value>> {
    u.require("admin")?;
    if b.name.trim().is_empty() { return Err(bad_request("name required")); }
    valid_url(&b.url)?;
    valid_interval(b.drift_interval_secs)?;
    let interval = b.drift_interval_secs.unwrap_or(900);
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM projects WHERE id = $1)").bind(pid).fetch_one(&st.db).await?;
    if !exists { return Err(not_found()); }
    let row = sqlx::query(&format!(
        "INSERT INTO targets (project_id, name, environment, url_enc, profile, require_approval, allow_force, trusted, drift_interval_secs) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING {COLS}"
    ))
    .bind(pid).bind(&b.name).bind(&b.environment).bind(encrypt(&st.key, &b.url)).bind(&b.profile).bind(b.require_approval).bind(b.allow_force).bind(b.trusted).bind(interval)
    .fetch_one(&st.db).await?;
    let tid: i64 = row.get("id");
    audit(&st.db, Some(&u), "target_create", Some(pid), Some(tid), json!({
        "name": b.name, "environment": b.environment, "profile": b.profile,
        "require_approval": b.require_approval, "allow_force": b.allow_force,
        "trusted": b.trusted, "drift_interval_secs": interval,
    })).await;
    Ok(Json(to_json(&st, &row).await?))
}

#[derive(Deserialize)]
struct Patch {
    name: Option<String>,
    environment: Option<String>,
    url: Option<String>,
    profile: Option<String>,
    require_approval: Option<bool>,
    allow_force: Option<bool>,
    trusted: Option<bool>,
    drift_interval_secs: Option<i32>,
}

async fn update(State(st): State<AppState>, u: User, Path(id): Path<i64>, Json(b): Json<Patch>) -> ApiResult<Json<Value>> {
    u.require("admin")?;
    let old = load(&st, id).await?;
    let pid: i64 = old.get("project_id");
    let url = b.url.as_deref().filter(|s| !s.is_empty());
    if let Some(x) = url { valid_url(x)?; }
    if b.name.as_deref().is_some_and(|n| n.trim().is_empty()) { return Err(bad_request("name required")); }
    valid_interval(b.drift_interval_secs)?;
    let mut changed = serde_json::Map::new();
    let mut note = |k: &str, v: Value| { changed.insert(k.into(), v); };
    if let Some(v) = &b.name { note("name", json!(v)); }
    if let Some(v) = &b.environment { note("environment", json!(v)); }
    if url.is_some() { note("url", json!("changed")); }
    if let Some(v) = &b.profile { note("profile", json!(v)); }
    if let Some(v) = b.require_approval { note("require_approval", json!(v)); }
    if let Some(v) = b.allow_force { note("allow_force", json!(v)); }
    if let Some(v) = b.trusted { note("trusted", json!(v)); }
    if let Some(v) = b.drift_interval_secs { note("drift_interval_secs", json!(v)); }
    let row = sqlx::query(&format!(
        "UPDATE targets SET name = COALESCE($2, name), environment = COALESCE($3, environment), url_enc = COALESCE($4, url_enc), profile = COALESCE($5, profile), require_approval = COALESCE($6, require_approval), allow_force = COALESCE($7, allow_force), trusted = COALESCE($8, trusted), drift_interval_secs = COALESCE($9, drift_interval_secs) WHERE id = $1 RETURNING {COLS}"
    ))
    .bind(id).bind(&b.name).bind(&b.environment).bind(url.map(|x| encrypt(&st.key, x))).bind(&b.profile).bind(b.require_approval).bind(b.allow_force).bind(b.trusted).bind(b.drift_interval_secs)
    .fetch_one(&st.db).await?;
    audit(&st.db, Some(&u), "target_update", Some(pid), Some(id), Value::Object(changed)).await;
    Ok(Json(to_json(&st, &row).await?))
}

async fn remove(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<StatusCode> {
    u.require("admin")?;
    let r = load(&st, id).await?;
    sqlx::query("DELETE FROM targets WHERE id = $1").bind(id).execute(&st.db).await?;
    audit(&st.db, Some(&u), "target_delete", Some(r.get("project_id")), Some(id), json!({"name": r.get::<String, _>("name")})).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn target_url(st: &AppState, id: i64) -> ApiResult<String> {
    let enc: String = sqlx::query_scalar("SELECT url_enc FROM targets WHERE id = $1").bind(id).fetch_optional(&st.db).await?.ok_or_else(not_found)?;
    decrypt(&st.key, &enc)
}

async fn probe(url: &str) -> Result<(i32, bool), String> {
    use sqlx::Connection;
    let mut c = sqlx::PgConnection::connect(url).await.map_err(|e| e.to_string())?;
    let v: String = sqlx::query_scalar("SHOW server_version_num").fetch_one(&mut c).await.map_err(|e| e.to_string())?;
    let applied: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname = 'rizome_migration')")
        .fetch_one(&mut c).await.map_err(|e| e.to_string())?;
    Ok((v.trim().parse::<i32>().unwrap_or(0) / 10000, applied))
}

async fn test(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    u.require("operator")?;
    let url = target_url(&st, id).await?;
    let r = match tokio::time::timeout(Duration::from_secs(5), probe(&url)).await {
        Ok(Ok((major, applied))) => json!({"ok": true, "server_major": major, "rizome_applied": applied}),
        Ok(Err(e)) => json!({"ok": false, "error": scrub_text(&url, &e)}),
        Err(_) => json!({"ok": false, "error": "connection timed out after 5s"}),
    };
    Ok(Json(r))
}

async fn refresh(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    u.require("operator")?;
    load(&st, id).await?;
    check_target(&st, id).await;
    Ok(Json(to_json(&st, &load(&st, id).await?).await?))
}

/// Runs the status check now and stores it in targets.status.
pub async fn check_target(st: &AppState, target_id: i64) {
    let mut status = json!({"checked_at": chrono::Utc::now(), "error": null, "errors": []});
    let mut url = String::new();
    let info: Option<(i64, String, Option<String>, String, String)> = sqlx::query_as(
        "SELECT t.project_id, p.path, p.commit, t.url_enc, t.profile FROM targets t JOIN projects p ON p.id = t.project_id WHERE t.id = $1",
    ).bind(target_id).fetch_optional(&st.db).await.ok().flatten();
    let Some((pid, path, commit, enc, profile)) = info else { return };
    match decrypt(&st.key, &enc) {
        Err(e) => status["error"] = json!(e.message),
        Ok(u) => {
            url = u;
            if commit.is_none() {
                status["error"] = json!("project not synced");
            } else {
                let dir = project_dir(st, pid, &path);
                let u2 = url.clone();
                match engine(st, dir, move |p| Box::pin(async move { p.status_with_profile(&u2, "", &profile).await })).await {
                    Ok(r) => {
                        let mut v = serde_json::to_value(&r).unwrap_or(json!({}));
                        v["checked_at"] = status["checked_at"].clone();
                        v["error"] = Value::Null;
                        v["errors"] = json!([]);
                        status = v;
                    }
                    Err(e) => {
                        let msg = e.first().map(|x| x.msg.clone()).unwrap_or_default();
                        status["error"] = json!(msg);
                        status["errors"] = errors_json(&e);
                    }
                }
            }
        }
    }
    // errors may echo the url or its password; `target` carries the full url
    scrub_status(&url, &mut status);
    let old: Option<Value> = sqlx::query_scalar("SELECT status FROM targets WHERE id = $1").bind(target_id).fetch_optional(&st.db).await.ok().flatten().flatten();
    let _ = sqlx::query("UPDATE targets SET status = $2 WHERE id = $1").bind(target_id).bind(&status).execute(&st.db).await;
    let n = status["drift"].as_array().map_or(0, |a| a.len());
    let old_n = old.as_ref().and_then(|s| s["drift"].as_array()).map_or(0, |a| a.len());
    if n > 0 && n != old_n {
        audit(&st.db, None, "drift_check", Some(pid), Some(target_id), json!({"drift": n})).await;
        let name: String = sqlx::query_scalar("SELECT name FROM targets WHERE id = $1").bind(target_id).fetch_one(&st.db).await.unwrap_or_default();
        let pname: String = sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(pid).fetch_one(&st.db).await.unwrap_or_default();
        let body = match status["drift"][0]["node"].as_str() {
            Some(node) => format!("{pname} · {n} items: {node}…"),
            None => format!("{pname} · {n} items"),
        };
        crate::notifications::notify(st, "drift", Some(pid), Some(target_id), None, &format!("Drift on {name}: {n} item(s)"), &body).await;
    }
}

pub fn spawn_drift_checker(st: AppState) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(10)).await;
        loop {
            let ids: Vec<i64> = sqlx::query_scalar(
                "SELECT id FROM targets WHERE status IS NULL OR (status->>'checked_at')::timestamptz < now() - make_interval(secs => drift_interval_secs) ORDER BY id",
            ).fetch_all(&st.db).await.unwrap_or_default();
            for id in ids {
                check_target(&st, id).await;
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
}
