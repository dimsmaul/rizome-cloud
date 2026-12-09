use crate::{audit, bad_request, ApiResult, AppState, User};
use axum::extract::{Path, State};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new().route("/users/{id}/targets", get(list).put(set))
}

/// Targets where the user is an applier.
async fn targets_of(st: &AppState, user_id: i64) -> ApiResult<Json<Value>> {
    let rows: Vec<(i64, String, i64, String, String)> = sqlx::query_as(
        "SELECT t.id, t.name, t.project_id, p.name, t.environment FROM target_appliers a JOIN targets t ON t.id = a.target_id JOIN projects p ON p.id = t.project_id WHERE a.user_id = $1 ORDER BY p.name, t.name",
    ).bind(user_id).fetch_all(&st.db).await?;
    Ok(Json(Value::Array(rows.into_iter().map(|(id, name, project_id, project_name, environment)| {
        json!({"id": id, "name": name, "project_id": project_id, "project_name": project_name, "environment": environment})
    }).collect())))
}

async fn list(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    u.require("admin")?;
    targets_of(&st, id).await
}

#[derive(Deserialize)]
struct Body {
    target_ids: Vec<i64>,
}

async fn set(State(st): State<AppState>, u: User, Path(id): Path<i64>, Json(b): Json<Body>) -> ApiResult<Json<Value>> {
    u.require("admin")?;
    let mut tx = st.db.begin().await?;
    // unknown ids fail the FK -> 500; check first for a clean 400
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM targets WHERE id = ANY($1)").bind(&b.target_ids).fetch_one(&mut *tx).await?;
    if n as usize != b.target_ids.iter().collect::<std::collections::HashSet<_>>().len() { return Err(bad_request("unknown target id")); }
    sqlx::query("DELETE FROM target_appliers WHERE user_id = $1").bind(id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO target_appliers (target_id, user_id) SELECT unnest($1::bigint[]), $2 ON CONFLICT DO NOTHING")
        .bind(&b.target_ids).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    audit(&st.db, Some(&u), "user_targets", None, None, json!({"user_id": id, "target_ids": b.target_ids})).await;
    targets_of(&st, id).await
}
