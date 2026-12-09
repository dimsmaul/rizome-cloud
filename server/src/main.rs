//! Rizome Cloud MVP backend: central migration control (CLOUD-MVP.md).

mod auth;
mod compare;
mod deployments;
mod github;
mod notifications;
mod plans;
mod reset;
mod schema;
mod schema_sql;
mod user_targets;
mod projects;
mod targets;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use base64::Engine as _;
use rand::RngCore;
use serde_json::{json, Value};
use sqlx::PgPool;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub key: [u8; 32],      // RIZOME_CLOUD_KEY: 64 hex chars
    pub data_dir: PathBuf,  // RIZOME_CLOUD_DATA: checkouts live in data_dir/projects/<id>
    pub scratch_url: String, // RIZOME_SCRATCH_URL: localhost admin URL; empty = rizome's docker scratch
    pub engine_slots: std::sync::Arc<tokio::sync::Semaphore>, // RIZOME_ENGINE_CONCURRENCY (default 4)
}

// ---------- errors ----------

/// An API error: {"error":{"code","message","fix"?}} with an HTTP status.
pub struct ApiError {
    pub status: StatusCode,
    pub code: String,
    pub message: String,
    pub errors: Option<Value>,
}

pub type ApiResult<T> = Result<T, ApiError>;

pub fn err(status: StatusCode, code: &str, message: impl Into<String>) -> ApiError {
    ApiError { status, code: code.into(), message: message.into(), errors: None }
}
pub fn bad_request(msg: impl Into<String>) -> ApiError { err(StatusCode::BAD_REQUEST, "BAD_INPUT", msg) }
pub fn not_found() -> ApiError { err(StatusCode::NOT_FOUND, "NOT_FOUND", "not found") }
pub fn forbidden(msg: impl Into<String>) -> ApiError { err(StatusCode::FORBIDDEN, "FORBIDDEN", msg) }
pub fn conflict(msg: impl Into<String>) -> ApiError { err(StatusCode::CONFLICT, "CONFLICT", msg) }

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut body = json!({"error": {"code": self.code, "message": self.message}});
        if let Some(e) = self.errors {
            body["errors"] = e;
        }
        (self.status, Json(body)).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        match &e {
            sqlx::Error::RowNotFound => not_found(),
            sqlx::Error::Database(d) if d.is_unique_violation() => conflict("already exists"),
            _ => {
                eprintln!("db error: {e}");
                err(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL", "internal error")
            }
        }
    }
}

// ---------- auth ----------

/// The logged-in user (session cookie `rz_session`). Extract it in a handler
/// to require login; call `require(...)` for a role.
#[derive(Clone, Debug, serde::Serialize)]
pub struct User {
    pub id: i64,
    pub email: String,
    pub role: String,
}

impl User {
    /// admin > operator > viewer.
    pub fn require(&self, role: &str) -> ApiResult<()> {
        let rank = |r: &str| match r { "admin" => 3, "operator" => 2, _ => 1 };
        if rank(&self.role) >= rank(role) { Ok(()) } else { Err(forbidden(format!("{role} role required"))) }
    }
}

pub fn session_token(parts: &Parts) -> Option<String> {
    let h = parts.headers.get(axum::http::header::COOKIE)?.to_str().ok()?;
    h.split(';').map(str::trim).find_map(|c| c.strip_prefix("rz_session=")).map(String::from)
}

impl FromRequestParts<AppState> for User {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, st: &AppState) -> Result<Self, Self::Rejection> {
        let unauth = || err(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "log in first");
        let tok = session_token(parts).ok_or_else(unauth)?;
        let row: Option<(i64, String, String)> = sqlx::query_as(
            "SELECT u.id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1 AND s.expires_at > now() AND u.disabled_at IS NULL AND u.removed_at IS NULL",
        ).bind(tok).fetch_optional(&st.db).await?;
        let (id, email, role) = row.ok_or_else(unauth)?;
        // Touch last_seen_at at most once a minute; failure must not block the request.
        let _ = sqlx::query("UPDATE users SET last_seen_at = now() WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '1 minute')")
            .bind(id).execute(&st.db).await;
        Ok(User { id, email, role })
    }
}

// ---------- audit (MV-21) ----------

/// Appends one audit entry. Never put a credential in `detail`.
pub async fn audit(db: &PgPool, user: Option<&User>, action: &str, project_id: Option<i64>, target_id: Option<i64>, detail: Value) {
    let r = sqlx::query("INSERT INTO audit (user_id, user_email, action, project_id, target_id, detail) VALUES ($1,$2,$3,$4,$5,$6)")
        .bind(user.map(|u| u.id)).bind(user.map(|u| u.email.clone())).bind(action)
        .bind(project_id).bind(target_id).bind(detail)
        .execute(db).await;
    if let Err(e) = r {
        eprintln!("audit write failed: {e}");
    }
}

// ---------- crypto (MV-6) ----------

/// AES-256-GCM; output base64(nonce || ciphertext).
pub fn encrypt(key: &[u8; 32], plain: &str) -> String {
    let c = Aes256Gcm::new(key.into());
    let mut nonce = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce);
    let mut out = nonce.to_vec();
    out.extend(c.encrypt(Nonce::from_slice(&nonce), plain.as_bytes()).expect("encrypt"));
    base64::engine::general_purpose::STANDARD.encode(out)
}

pub fn decrypt(key: &[u8; 32], enc: &str) -> ApiResult<String> {
    let fail = || err(StatusCode::INTERNAL_SERVER_ERROR, "DECRYPT", "cannot decrypt stored credential (wrong RIZOME_CLOUD_KEY?)");
    let b = base64::engine::general_purpose::STANDARD.decode(enc).map_err(|_| fail())?;
    if b.len() < 12 { return Err(fail()); }
    let c = Aes256Gcm::new(key.into());
    let p = c.decrypt(Nonce::from_slice(&b[..12]), &b[12..]).map_err(|_| fail())?;
    String::from_utf8(p).map_err(|_| fail())
}

// ---------- engine ----------

pub type EngineFuture<T> = Pin<Box<dyn Future<Output = Result<T, rizome::model::Errors>>>>;

/// Runs rizome engine work on a dedicated thread with its own runtime
/// (rizome::app::Project is not Send/Sync). Opens the project at `dir`,
/// points it at the scratch server, then runs `f`.
/// Usage: `engine(&st, dir, |p| Box::pin(async move { p.status(&url, "").await })).await`
pub async fn engine<T: Send + 'static>(
    st: &AppState,
    dir: PathBuf,
    f: impl FnOnce(rizome::app::Project) -> EngineFuture<T> + Send + 'static,
) -> Result<T, rizome::model::Errors> {
    let scratch_url = st.scratch_url.clone();
    // The tree cache lives outside the checkout so repo content cannot forge it.
    let cache_dir = {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        dir.to_string_lossy().hash(&mut h);
        st.data_dir.join("cache").join(format!("{:016x}", h.finish()))
    };
    let _permit = st.engine_slots.acquire().await.expect("engine semaphore");
    tokio::task::spawn_blocking(move || {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("runtime");
        rt.block_on(async move {
            let mut p = rizome::app::open(&dir, false)?;
            p.use_cache(&cache_dir);
            if !scratch_url.is_empty() {
                let s = rizome::postgres::open_scratch(&scratch_url).await.map_err(rizome::app::scratch_err)?;
                p.use_scratch(s);
            }
            f(p).await
        })
    })
    .await
    .unwrap_or_else(|e| Err(rizome::app::fail("INTERNAL", format!("engine task: {e}"), "")))
}

/// Engine errors as JSON array [{code,node?,pos,message,fix?}].
pub fn errors_json(e: &rizome::model::Errors) -> Value {
    serde_json::to_value(e).unwrap_or(json!([]))
}

/// Engine errors as a 422 API error carrying the list under "errors".
pub struct EngineError(pub rizome::model::Errors);
impl IntoResponse for EngineError {
    fn into_response(self) -> Response {
        let first = self.0.first().map(|e| e.msg.clone()).unwrap_or_default();
        (StatusCode::UNPROCESSABLE_ENTITY, Json(json!({"error": {"code": "ENGINE", "message": first}, "errors": errors_json(&self.0)}))).into_response()
    }
}
impl From<EngineError> for ApiError {
    fn from(e: EngineError) -> Self {
        let first = e.0.first();
        let mut a = err(StatusCode::UNPROCESSABLE_ENTITY, first.map(|x| x.code.as_str()).unwrap_or("ENGINE"), first.map(|x| x.msg.clone()).unwrap_or_default());
        a.errors = Some(errors_json(&e.0));
        a
    }
}

/// The project folder (where rizome.hcl is) of a synced project.
pub fn project_dir(st: &AppState, project_id: i64, path: &str) -> PathBuf {
    st.data_dir.join("projects").join(project_id.to_string()).join(path)
}

// ---------- main ----------

#[tokio::main]
async fn main() {
    let env = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
    let db_url = env("DATABASE_URL", "postgres://rizome:rizome@127.0.0.1:5440/rizome_cloud");
    let key_hex = std::env::var("RIZOME_CLOUD_KEY").expect("RIZOME_CLOUD_KEY (64 hex chars) is required");
    let key: [u8; 32] = hex::decode(key_hex.trim()).ok().and_then(|v| v.try_into().ok()).expect("RIZOME_CLOUD_KEY must be 64 hex chars");
    let db = PgPool::connect(&db_url).await.expect("connect DATABASE_URL");
    sqlx::migrate!().run(&db).await.expect("migrate");
    let st = AppState {
        db,
        key,
        data_dir: PathBuf::from(env("RIZOME_CLOUD_DATA", "./data")),
        scratch_url: env("RIZOME_SCRATCH_URL", ""),
        engine_slots: std::sync::Arc::new(tokio::sync::Semaphore::new(
            env("RIZOME_ENGINE_CONCURRENCY", "4").parse().unwrap_or(4),
        )),
    };
    // Runs killed by a restart: never leave a target blocked by "applying".
    sqlx::query("UPDATE plans SET status = CASE status WHEN 'applying' THEN 'apply_failed' ELSE 'failed' END, errors = '[{\"code\":\"INTERRUPTED\",\"message\":\"server restarted during this run; check the target status\"}]' WHERE status IN ('pending','applying')")
        .execute(&st.db).await.expect("reset interrupted plans");
    auth::bootstrap(&st).await;
    targets::spawn_drift_checker(st.clone());
    projects::spawn_syncer(st.clone());

    let web = env("RIZOME_CLOUD_WEB", "./web/dist");
    let spa = tower_http::services::ServeDir::new(&web)
        .fallback(tower_http::services::ServeFile::new(format!("{web}/index.html")));
    let api = Router::new()
        .merge(auth::router())
        .merge(projects::router())
        .merge(github::router())
        .merge(targets::router())
        .merge(plans::router())
        .merge(schema::router())
        .merge(deployments::router())
        .merge(user_targets::router())
        .merge(notifications::router())
        .merge(reset::router())
        .merge(compare::router())
        .merge(schema_sql::router());
    let app = Router::new().nest("/api", api).fallback_service(spa).with_state(st);
    let addr = env("RIZOME_CLOUD_ADDR", "0.0.0.0:8080");
    let l = tokio::net::TcpListener::bind(&addr).await.expect("bind");
    eprintln!("rizome-cloud listening on {addr}");
    axum::serve(l, app).await.unwrap();
}
