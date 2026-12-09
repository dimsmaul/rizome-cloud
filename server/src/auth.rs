use crate::{audit, bad_request, err, not_found, ApiResult, AppState, User};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/me", get(me))
        .route("/users", get(list_users).post(create_user))
        .route("/users/{id}", patch(update_user).delete(remove_user))
        .route("/audit", get(list_audit))
}

fn hash_password(pw: &str) -> ApiResult<String> {
    let salt = SaltString::generate(&mut rand::rngs::OsRng);
    Argon2::default().hash_password(pw.as_bytes(), &salt).map(|h| h.to_string()).map_err(|e| {
        eprintln!("hash error: {e}");
        err(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL", "internal error")
    })
}

fn dummy_hash() -> &'static str {
    static H: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    H.get_or_init(|| hash_password("rizome-dummy-password").unwrap_or_default())
}

#[derive(Deserialize)]
struct LoginReq {
    email: String,
    password: String,
}

async fn login(State(st): State<AppState>, Json(req): Json<LoginReq>) -> ApiResult<impl IntoResponse> {
    let row: Option<(i64, String, String, String)> =
        sqlx::query_as("SELECT id, email, role, password_hash FROM users WHERE email = $1 AND disabled_at IS NULL AND removed_at IS NULL")
            .bind(&req.email).fetch_optional(&st.db).await?;
    // Unknown email: still verify against a dummy hash so timing does not reveal it.
    let hash_str = row.as_ref().map(|r| r.3.as_str()).unwrap_or_else(|| dummy_hash());
    let verified = PasswordHash::new(hash_str)
        .map(|p| Argon2::default().verify_password(req.password.as_bytes(), &p).is_ok())
        .unwrap_or(false);
    let ok = row.filter(|_| verified);
    let Some((id, email, role, _)) = ok else {
        let logged = if req.email.contains('@') && req.email.len() < 200 { req.email.as_str() } else { "(invalid)" };
        audit(&st.db, None, "login_failed", None, None, json!({"email": logged})).await;
        return Err(err(StatusCode::UNAUTHORIZED, "BAD_LOGIN", "wrong email or password"));
    };
    let mut b = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut b);
    let token = hex::encode(b);
    sqlx::query("INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, now() + interval '7 days')")
        .bind(&token).bind(id).execute(&st.db).await?;
    sqlx::query("UPDATE users SET last_seen_at = now() WHERE id = $1").bind(id).execute(&st.db).await?;
    let user = User { id, email, role };
    audit(&st.db, Some(&user), "login", None, None, json!({})).await;
    let secure = if std::env::var("RIZOME_CLOUD_SECURE_COOKIE").as_deref() == Ok("1") { "; Secure" } else { "" };
    let cookie = format!("rz_session={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800{secure}");
    Ok(([(header::SET_COOKIE, cookie)], Json(user)))
}

async fn logout(State(st): State<AppState>, headers: HeaderMap) -> ApiResult<impl IntoResponse> {
    let tok = headers.get(header::COOKIE).and_then(|h| h.to_str().ok()).and_then(|h| {
        h.split(';').map(str::trim).find_map(|c| c.strip_prefix("rz_session=")).map(String::from)
    });
    if let Some(t) = tok {
        sqlx::query("DELETE FROM sessions WHERE token = $1").bind(t).execute(&st.db).await?;
    }
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, "rz_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0")]))
}

async fn me(user: User) -> Json<User> {
    Json(user)
}

async fn list_users(State(st): State<AppState>, user: User) -> ApiResult<Json<Value>> {
    user.require("admin")?;
    let rows: Vec<(i64, String, String, String, bool, Option<DateTime<Utc>>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, email, name, role, disabled_at IS NOT NULL, last_seen_at, created_at
         FROM users WHERE removed_at IS NULL ORDER BY id",
    )
    .fetch_all(&st.db).await?;
    Ok(Json(rows.into_iter().map(|(id, email, name, role, disabled, last_seen_at, created_at)| {
        json!({"id": id, "email": email, "name": name, "role": role, "status": if disabled { "disabled" } else { "active" },
               "last_seen_at": last_seen_at, "created_at": created_at})
    }).collect()))
}

#[derive(Deserialize)]
struct NewUser {
    email: String,
    password: String,
    role: String,
    name: Option<String>,
}

async fn create_user(State(st): State<AppState>, user: User, Json(req): Json<NewUser>) -> ApiResult<Json<Value>> {
    user.require("admin")?;
    if !["admin", "operator", "viewer"].contains(&req.role.as_str()) {
        return Err(bad_request("role must be admin, operator or viewer"));
    }
    if req.password.chars().count() < 8 {
        return Err(bad_request("password must be at least 8 characters"));
    }
    if !req.email.contains('@') {
        return Err(bad_request("invalid email"));
    }
    let hash = hash_password(&req.password)?;
    let (id, created_at): (i64, DateTime<Utc>) =
        sqlx::query_as("INSERT INTO users (email, password_hash, role, name) VALUES ($1,$2,$3,$4) RETURNING id, created_at")
            .bind(&req.email).bind(hash).bind(&req.role).bind(req.name.as_deref().unwrap_or("")).fetch_one(&st.db).await?;
    audit(&st.db, Some(&user), "user_create", None, None, json!({"email": req.email, "role": req.role})).await;
    Ok(Json(json!({"id": id, "email": req.email, "name": req.name.unwrap_or_default(), "role": req.role, "created_at": created_at})))
}

#[derive(Deserialize)]
struct UpdateUser {
    role: Option<String>,
    name: Option<String>,
    disabled: Option<bool>,
}

/// Admins still active after `id` is demoted, disabled or removed; the guard SQL fragments below mirror this.
const OTHER_ADMIN: &str = "EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND id <> $1 AND disabled_at IS NULL AND removed_at IS NULL)";

async fn update_user(State(st): State<AppState>, user: User, Path(id): Path<i64>, Json(req): Json<UpdateUser>) -> ApiResult<Json<Value>> {
    user.require("admin")?;
    if req.role.as_deref().is_some_and(|r| !["admin", "operator", "viewer"].contains(&r)) {
        return Err(bad_request("role must be admin, operator or viewer"));
    }
    // Atomic: demoting or disabling the only active admin matches no row.
    let sql = format!(
        "UPDATE users SET role = COALESCE($2, role), name = COALESCE($3, name),
           disabled_at = CASE WHEN $4::bool IS NULL THEN disabled_at WHEN $4 THEN COALESCE(disabled_at, now()) ELSE NULL END
         WHERE id = $1 AND removed_at IS NULL
           AND (role <> 'admin' OR disabled_at IS NOT NULL OR (COALESCE($2, 'admin') = 'admin' AND $4::bool IS NOT TRUE) OR {OTHER_ADMIN})
         RETURNING email, role, name, disabled_at IS NOT NULL"
    );
    let row: Option<(String, String, String, bool)> = sqlx::query_as(&sql)
        .bind(id).bind(&req.role).bind(&req.name).bind(req.disabled).fetch_optional(&st.db).await?;
    let Some((email, role, name, disabled)) = row else {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND removed_at IS NULL)").bind(id).fetch_one(&st.db).await?;
        return Err(if exists { bad_request("cannot demote or disable the last admin") } else { not_found() });
    };
    if req.disabled == Some(true) {
        sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(id).execute(&st.db).await?;
    }
    let mut changed = serde_json::Map::new();
    if let Some(r) = &req.role { changed.insert("role".into(), json!(r)); }
    if let Some(n) = &req.name { changed.insert("name".into(), json!(n)); }
    if let Some(d) = req.disabled { changed.insert("disabled".into(), json!(d)); }
    audit(&st.db, Some(&user), "user_update", None, None, json!({"email": email, "changed": changed})).await;
    Ok(Json(json!({"id": id, "email": email, "name": name, "role": role, "status": if disabled { "disabled" } else { "active" }})))
}

async fn remove_user(State(st): State<AppState>, user: User, Path(id): Path<i64>) -> ApiResult<StatusCode> {
    user.require("admin")?;
    if id == user.id {
        return Err(bad_request("cannot remove yourself"));
    }
    let sql = format!(
        "UPDATE users SET removed_at = now(), disabled_at = COALESCE(disabled_at, now())
         WHERE id = $1 AND removed_at IS NULL
           AND (role <> 'admin' OR disabled_at IS NOT NULL OR {OTHER_ADMIN})
         RETURNING email"
    );
    let row: Option<(String,)> = sqlx::query_as(&sql).bind(id).fetch_optional(&st.db).await?;
    let Some((email,)) = row else {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND removed_at IS NULL)").bind(id).fetch_one(&st.db).await?;
        return Err(if exists { bad_request("cannot remove the last admin") } else { not_found() });
    };
    sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(id).execute(&st.db).await?;
    audit(&st.db, Some(&user), "user_remove", None, None, json!({"email": email})).await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct AuditQ {
    project_id: Option<i64>,
    target_id: Option<i64>,
    action: Option<String>,
    user: Option<String>,
    from: Option<DateTime<Utc>>,
    to: Option<DateTime<Utc>>,
    before_id: Option<i64>,
    limit: Option<i64>,
}

async fn list_audit(State(st): State<AppState>, user: User, Query(q): Query<AuditQ>) -> ApiResult<Json<Value>> {
    user.require("viewer")?;
    let rows: Vec<(i64, DateTime<Utc>, Option<String>, String, Option<i64>, Option<i64>, Value)> = sqlx::query_as(
        "SELECT id, at, user_email, action, project_id, target_id, detail FROM audit
         WHERE ($1::bigint IS NULL OR project_id = $1) AND ($2::bigint IS NULL OR target_id = $2)
           AND ($3::text IS NULL OR action = $3) AND ($4::text IS NULL OR user_email ILIKE '%' || $4 || '%')
           AND ($5::timestamptz IS NULL OR at >= $5) AND ($6::timestamptz IS NULL OR at <= $6)
           AND ($7::bigint IS NULL OR id < $7)
         ORDER BY id DESC LIMIT $8",
    )
    .bind(q.project_id).bind(q.target_id).bind(q.action).bind(q.user)
    .bind(q.from).bind(q.to).bind(q.before_id).bind(q.limit.unwrap_or(200).clamp(1, 1000))
    .fetch_all(&st.db).await?;
    Ok(Json(rows.into_iter().map(|(id, at, user_email, action, project_id, target_id, detail)| {
        json!({"id": id, "at": at, "user_email": user_email, "action": action, "project_id": project_id, "target_id": target_id, "detail": detail})
    }).collect()))
}

/// Creates the first admin when there are no users.
pub async fn bootstrap(st: &AppState) {
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(&st.db).await.expect("count users");
    if n > 0 {
        return;
    }
    let email = std::env::var("RIZOME_ADMIN_EMAIL").unwrap_or_else(|_| "admin@rizome.local".into());
    let pw = std::env::var("RIZOME_ADMIN_PASSWORD").unwrap_or_else(|_| "admin12345".into());
    let hash = hash_password(&pw).unwrap_or_else(|_| panic!("hash admin password"));
    sqlx::query("INSERT INTO users (email, password_hash, role) VALUES ($1,$2,'admin')")
        .bind(&email).bind(hash).execute(&st.db).await.expect("create admin");
    eprintln!("created initial admin {email}");
}
