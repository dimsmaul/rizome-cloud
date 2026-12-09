//! GitHub OAuth connection: one instance-wide user token, used by projects with use_github.

use crate::{audit, encrypt, err, ApiError, ApiResult, AppState, User};
use axum::extract::{Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/github", get(status).delete(disconnect))
        .route("/github/connect", post(connect))
        .route("/github/callback", get(callback))
}

/// (client_id, client_secret) when both are set and non-empty.
fn config() -> Option<(String, String)> {
    let get = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    Some((get("RIZOME_GITHUB_CLIENT_ID")?, get("RIZOME_GITHUB_CLIENT_SECRET")?))
}

/// Percent-encodes everything but unreserved characters.
fn urlencode(s: &str) -> String {
    s.bytes().map(|b| match b {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
        _ => format!("%{b:02X}"),
    }).collect()
}

async fn status(State(st): State<AppState>, _u: User) -> ApiResult<Json<Value>> {
    let row: Option<(String, String, Option<String>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT g.login, g.scopes, u.email, g.connected_at FROM github_connection g LEFT JOIN users u ON u.id = g.connected_by",
    ).fetch_optional(&st.db).await?;
    let configured = config().is_some();
    Ok(Json(match row {
        Some((login, scopes, by, at)) => json!({"configured": configured, "connected": true, "login": login, "scopes": scopes, "connected_by": by, "connected_at": at}),
        None => json!({"configured": configured, "connected": false, "login": null, "scopes": null, "connected_by": null, "connected_at": null}),
    }))
}

async fn connect(State(st): State<AppState>, u: User) -> ApiResult<Json<Value>> {
    u.require("admin")?;
    let (client_id, _) = config().ok_or_else(|| err(StatusCode::BAD_REQUEST, "GITHUB_NOT_CONFIGURED", "GitHub OAuth is not configured on this server"))?;
    let mut raw = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut raw);
    let state = hex::encode(raw);
    sqlx::query("DELETE FROM github_oauth_states WHERE expires_at < now()").execute(&st.db).await?;
    sqlx::query("INSERT INTO github_oauth_states (state, user_id, expires_at) VALUES ($1, $2, now() + interval '10 minutes')")
        .bind(&state).bind(u.id).execute(&st.db).await?;
    Ok(Json(json!({"url": format!("https://github.com/login/oauth/authorize?client_id={}&scope=repo&state={state}", urlencode(&client_id))})))
}

async fn disconnect(State(st): State<AppState>, u: User) -> ApiResult<StatusCode> {
    u.require("admin")?;
    sqlx::query("DELETE FROM github_connection").execute(&st.db).await?;
    audit(&st.db, Some(&u), "github_disconnect", None, None, json!({})).await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
}

fn redirect(to: &str) -> Response {
    (StatusCode::FOUND, [(header::LOCATION, to.to_string())]).into_response()
}

async fn callback(State(st): State<AppState>, u: Result<User, ApiError>, Query(q): Query<CallbackQuery>) -> Response {
    match finish(&st, u, q).await {
        Ok(()) => redirect("/settings?github=connected"),
        Err(m) => redirect(&format!("/settings?github=error&message={}", urlencode(&m))),
    }
}

/// True when the stored state row exists, is unexpired and belongs to `user_id`.
fn state_valid(row: Option<(i64, DateTime<Utc>)>, user_id: i64, now: DateTime<Utc>) -> bool {
    matches!(row, Some((owner, exp)) if owner == user_id && exp > now)
}

/// Errors are short, user-facing and never contain the token, code or secret.
async fn finish(st: &AppState, u: Result<User, ApiError>, q: CallbackQuery) -> Result<(), String> {
    let u = u.map_err(|_| "log in as an admin first".to_string())?;
    u.require("admin").map_err(|_| "admin role required".to_string())?;
    let (Some(code), Some(state)) = (q.code, q.state) else {
        return Err("GitHub did not return an authorization code".into());
    };
    let (client_id, client_secret) = config().ok_or("GitHub OAuth is not configured")?;
    // Consume the state whether or not it is valid.
    let row: Option<(i64, DateTime<Utc>)> = sqlx::query_as("DELETE FROM github_oauth_states WHERE state = $1 RETURNING user_id, expires_at")
        .bind(&state).fetch_optional(&st.db).await.map_err(|e| { eprintln!("db error: {e}"); "internal error".to_string() })?;
    if !state_valid(row, u.id, Utc::now()) {
        return Err("invalid or expired state; start the connection again".into());
    }
    let http = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).user_agent("rizome-cloud").build()
        .map_err(|_| "cannot create HTTP client".to_string())?;
    let tok: Value = http.post("https://github.com/login/oauth/access_token")
        .header(header::ACCEPT, "application/json")
        .json(&json!({"client_id": client_id, "client_secret": client_secret, "code": code}))
        .send().await.map_err(|_| "could not reach GitHub".to_string())?
        .json().await.map_err(|_| "unexpected response from GitHub".to_string())?;
    let Some(token) = tok["access_token"].as_str().filter(|t| !t.is_empty()) else {
        return Err(format!("GitHub rejected the code ({})", tok["error"].as_str().unwrap_or("no token returned")));
    };
    let resp = http.get("https://api.github.com/user")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::ACCEPT, "application/vnd.github+json")
        .send().await.map_err(|_| "could not reach GitHub".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("GitHub user lookup failed (HTTP {})", resp.status().as_u16()));
    }
    let scopes = resp.headers().get("x-oauth-scopes").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let user: Value = resp.json().await.map_err(|_| "unexpected response from GitHub".to_string())?;
    let login = user["login"].as_str().ok_or("GitHub did not return a login")?.to_string();
    sqlx::query("INSERT INTO github_connection (id, login, token_enc, scopes, connected_by, connected_at) VALUES (1, $1, $2, $3, $4, now()) \
        ON CONFLICT (id) DO UPDATE SET login = $1, token_enc = $2, scopes = $3, connected_by = $4, connected_at = now()")
        .bind(&login).bind(encrypt(&st.key, token)).bind(&scopes).bind(u.id)
        .execute(&st.db).await.map_err(|e| { eprintln!("db error: {e}"); "internal error".to_string() })?;
    audit(&st.db, Some(&u), "github_connect", None, None, json!({"login": login, "scopes": scopes})).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_validation() {
        let now = Utc::now();
        let hour = chrono::Duration::hours(1);
        assert!(state_valid(Some((7, now + hour)), 7, now));
        assert!(!state_valid(Some((7, now - hour)), 7, now), "expired");
        assert!(!state_valid(Some((8, now + hour)), 7, now), "wrong user");
        assert!(!state_valid(None, 7, now), "unknown");
    }

    #[test]
    fn urlencode_escapes() {
        assert_eq!(urlencode("a b&c=é"), "a%20b%26c%3D%C3%A9");
    }
}
