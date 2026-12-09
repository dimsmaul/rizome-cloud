use crate::*;
use axum::extract::{Path, Query, State};
use axum::routing::get;
use rizome::app::{DesiredOptions, PlanOptions};
use serde::Deserialize;
use std::collections::BTreeSet;

pub fn router() -> Router<AppState> {
    Router::new().route("/targets/{id}/compare", get(compare))
}

#[derive(Deserialize)]
struct Q {
    #[serde(default)]
    commit: String,
}

/// Dry-run plan of a commit against the target; nothing is stored, the URL is never returned.
async fn compare(State(st): State<AppState>, _u: User, Path(tid): Path<i64>, Query(q): Query<Q>) -> ApiResult<Json<Value>> {
    if q.commit.starts_with('-') {
        return Err(bad_request("invalid 'commit'"));
    }
    let (pid, path, synced, url_enc, profile): (i64, String, Option<String>, String, String) = sqlx::query_as(
        "SELECT p.id, p.path, p.commit, t.url_enc, t.profile FROM targets t JOIN projects p ON p.id = t.project_id WHERE t.id = $1",
    ).bind(tid).fetch_one(&st.db).await?;
    let url = decrypt(&st.key, &url_enc)?;
    let synced = synced.ok_or_else(|| conflict("project not synced"))?;
    let commit = if q.commit.is_empty() { synced } else { resolve_commit(&st, pid, &q.commit).await? };

    let o = PlanOptions {
        desired: DesiredOptions { to: commit.clone(), profile, ..Default::default() },
        db: url.clone(),
        allow_hazards: vec!["all".into()],
        ..Default::default()
    };
    let r = engine(&st, project_dir(&st, pid, &path), move |p| Box::pin(async move { p.plan(o).await })).await;
    let scrub = |s: &str| crate::targets::scrub_text(&url, s);
    let msgs = |v: &Value| -> Vec<String> {
        v.as_array().into_iter().flatten().filter_map(|e| e["message"].as_str()).map(&scrub).collect()
    };
    let (mut changes, mut hazards) = (vec![], BTreeSet::new());
    let mut errors: Vec<String>;
    match r {
        Err(e) => errors = msgs(&errors_json(&e)),
        Ok(r) => {
            errors = msgs(&errors_json(&r.errors));
            match serde_json::to_value(&r) {
                Err(_) => errors.push("cannot serialize plan result".into()),
                Ok(v) => {
                    for c in v["changes"].as_array().into_iter().flatten() {
                        changes.push(json!({"node": c["node"], "op": c["op"]}));
                    }
                    for h in v["plan"]["hazards"].as_array().into_iter().flatten() {
                        if let Some(t) = h["type"].as_str() {
                            hazards.insert(t.to_string());
                        }
                    }
                }
            }
        }
    }
    Ok(Json(json!({"commit": commit, "pending": changes.len(), "changes": changes, "hazards": hazards, "errors": errors})))
}

/// Pins a ref to a commit SHA of the project checkout (same method as plans.rs).
async fn resolve_commit(st: &AppState, pid: i64, rev: &str) -> ApiResult<String> {
    let root = st.data_dir.join("projects").join(pid.to_string());
    let out = tokio::process::Command::new("git").arg("-C").arg(&root).args(["rev-parse", "--verify", "--end-of-options"])
        .arg(format!("{rev}^{{commit}}")).output().await
        .map_err(|e| bad_request(format!("cannot run git: {e}")))?;
    let sha = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !out.status.success() || sha.is_empty() {
        return Err(bad_request(format!("cannot resolve '{rev}' to a commit")));
    }
    Ok(sha)
}
