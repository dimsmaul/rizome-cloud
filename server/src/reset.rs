use crate::{audit, bad_request, err, ApiResult, AppState, User};
use argon2::password_hash::{PasswordHasher, SaltString};
use argon2::Argon2;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/users/{id}/reset-link", post(reset_link))
        .route("/auth/reset", post(reset))
}

fn hash_password(pw: &str) -> ApiResult<String> {
    let salt = SaltString::generate(&mut rand::rngs::OsRng);
    Argon2::default().hash_password(pw.as_bytes(), &salt).map(|h| h.to_string()).map_err(|e| {
        eprintln!("hash error: {e}");
        err(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL", "internal error")
    })
}

async fn reset_link(State(st): State<AppState>, user: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    user.require("admin")?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND removed_at IS NULL)")
        .bind(id).fetch_one(&st.db).await?;
    if !exists {
        return Err(err(StatusCode::NOT_FOUND, "NOT_FOUND", "user not found"));
    }
    let mut b = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut b);
    let token = hex::encode(b);
    // ponytail: token stored raw; hash with sha256 when sha2 is added.
    let expires_at: DateTime<Utc> = sqlx::query_scalar(
        "INSERT INTO reset_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '24 hours') RETURNING expires_at",
    )
    .bind(&token).bind(id).fetch_one(&st.db).await?;
    audit(&st.db, Some(&user), "reset_link", None, None, json!({"user_id": id})).await;
    let base = std::env::var("RIZOME_CLOUD_URL").unwrap_or_else(|_| "http://localhost:8080".into());
    Ok(Json(json!({"url": format!("{}/reset?token={token}", base.trim_end_matches('/')), "expires_at": expires_at})))
}

#[derive(Deserialize)]
struct ResetReq {
    token: String,
    password: String,
}

async fn reset(State(st): State<AppState>, Json(req): Json<ResetReq>) -> ApiResult<Json<Value>> {
    if req.password.chars().count() < 8 {
        return Err(bad_request("password must be at least 8 characters"));
    }
    let hash = hash_password(&req.password)?;
    // Atomic claim: only one caller can flip used_at for a valid token.
    let row: Option<(i64,)> = sqlx::query_as(
        "UPDATE reset_tokens t SET used_at = now() FROM users u
         WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now()
           AND u.id = t.user_id AND u.removed_at IS NULL
         RETURNING t.user_id",
    )
    .bind(&req.token).fetch_optional(&st.db).await?;
    let Some((uid,)) = row else {
        return Err(bad_request("reset link is invalid or expired"));
    };
    sqlx::query("UPDATE users SET password_hash = $2 WHERE id = $1").bind(uid).bind(hash).execute(&st.db).await?;
    sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(uid).execute(&st.db).await?;
    audit(&st.db, None, "password_reset", None, None, json!({"user_id": uid})).await;
    Ok(Json(json!({"ok": true})))
}
