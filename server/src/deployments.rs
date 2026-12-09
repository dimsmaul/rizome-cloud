use crate::{ApiResult, AppState, User};
use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::Value;

pub fn router() -> Router<AppState> {
    Router::new().route("/deployments", get(list))
}

#[derive(Deserialize)]
struct Q {
    project_id: Option<i64>,
    target_id: Option<i64>,
    status: Option<String>,
    from: Option<chrono::DateTime<chrono::Utc>>,
    to: Option<chrono::DateTime<chrono::Utc>>,
    created_by: Option<String>,
    limit: Option<i64>,
}

/// Deployment log: every plan with its project/target, newest first.
async fn list(_u: User, State(st): State<AppState>, Query(q): Query<Q>) -> ApiResult<Json<Vec<Value>>> {
    let rows: Vec<(Value,)> = sqlx::query_as(
        r#"SELECT jsonb_build_object(
            'plan_id', p.id, 'project_id', pr.id, 'project_name', pr.name,
            'target_id', t.id, 'target_name', t.name, 'environment', t.environment,
            'status', p.status, 'to', p."to", 'commit', p.commit, 'profile', p.profile,
            'created_by', cu.email, 'created_at', p.created_at,
            'approved_by', au.email, 'approved_at', p.approved_at, 'applied_at', p.applied_at,
            'changes', CASE WHEN jsonb_typeof(p.result->'changes') = 'array'
                            THEN jsonb_array_length(p.result->'changes') ELSE 0 END,
            'hazards', COALESCE((SELECT jsonb_agg(DISTINCT h->>'type')
                FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.result->'plan'->'hazards') = 'array'
                                               THEN p.result->'plan'->'hazards' ELSE '[]'::jsonb END) h
                WHERE h->>'type' IS NOT NULL), '[]'::jsonb),
            'applied', (p.apply_result->>'applied')::boolean,
            'error', COALESCE(p.apply_result->'errors'->0->>'message',
                              p.errors->0->>'message',
                              p.result->'errors'->0->>'message')
        )
        FROM plans p
        JOIN targets t ON t.id = p.target_id
        JOIN projects pr ON pr.id = t.project_id
        JOIN users cu ON cu.id = p.created_by
        LEFT JOIN users au ON au.id = p.approved_by
        WHERE ($1::bigint IS NULL OR t.project_id = $1)
          AND ($2::bigint IS NULL OR p.target_id = $2)
          AND ($3::text IS NULL OR p.status = $3)
          AND ($4::timestamptz IS NULL OR p.created_at >= $4)
          AND ($5::timestamptz IS NULL OR p.created_at < $5)
          AND ($6::text IS NULL OR cu.email = $6)
        ORDER BY p.created_at DESC, p.id DESC
        LIMIT $7"#,
    )
    .bind(q.project_id)
    .bind(q.target_id)
    .bind(q.status)
    .bind(q.from)
    .bind(q.to)
    .bind(q.created_by)
    .bind(q.limit.unwrap_or(200).clamp(1, 1000))
    .fetch_all(&st.db)
    .await?;
    Ok(Json(rows.into_iter().map(|r| r.0).collect()))
}
