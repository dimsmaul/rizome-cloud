//! In-app notifications: fan-out to admins/operators + per-user inbox.

use crate::{ApiResult, AppState, User};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/notifications", get(list))
        .route("/notifications/count", get(count))
        .route("/notifications/read-all", post(read_all))
        .route("/notifications/{id}/read", post(read_one))
}

#[derive(Deserialize)]
struct ListQ {
    unread: Option<String>,
    limit: Option<i64>,
}

async fn list(State(st): State<AppState>, user: User, Query(q): Query<ListQ>) -> ApiResult<Json<Value>> {
    let unread = matches!(q.unread.as_deref(), Some("1" | "true"));
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(n) FROM notifications n WHERE user_id = $1 AND (NOT $2 OR read_at IS NULL) ORDER BY created_at DESC, id DESC LIMIT $3",
    ).bind(user.id).bind(unread).bind(limit).fetch_all(&st.db).await?;
    Ok(Json(Value::Array(rows)))
}

async fn count(State(st): State<AppState>, user: User) -> ApiResult<Json<Value>> {
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL")
        .bind(user.id).fetch_one(&st.db).await?;
    Ok(Json(json!({"unread": n})))
}

async fn read_one(State(st): State<AppState>, user: User, Path(id): Path<i64>) -> ApiResult<StatusCode> {
    sqlx::query("UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL")
        .bind(id).bind(user.id).execute(&st.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn read_all(State(st): State<AppState>, user: User) -> ApiResult<StatusCode> {
    sqlx::query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL")
        .bind(user.id).execute(&st.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Fan-out helper used by other modules. One row per active admin/operator.
/// ponytail: every kind goes to admins + operators; split per kind if audiences diverge.
pub async fn notify(st: &AppState, kind: &str, project_id: Option<i64>, target_id: Option<i64>, plan_id: Option<i64>, title: &str, body: &str) {
    let r = sqlx::query(
        "INSERT INTO notifications (user_id, kind, project_id, target_id, plan_id, title, body) \
         SELECT id, $1, $2, $3, $4, $5, $6 FROM users \
         WHERE role IN ('admin','operator') AND disabled_at IS NULL AND removed_at IS NULL",
    ).bind(kind).bind(project_id).bind(target_id).bind(plan_id).bind(title).bind(body)
        .execute(&st.db).await;
    if let Err(e) = r {
        eprintln!("notify {kind} failed: {e}");
    }
}
