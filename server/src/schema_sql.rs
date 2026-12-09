//! Per-node SQL of a version diff.

use crate::projects::load_project;
use crate::{conflict, engine, project_dir, ApiResult, AppState, EngineError, User};
use axum::extract::{Path, Query, State};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new().route("/projects/{id}/versions/diff/sql", get(diff_sql))
}

#[derive(Deserialize)]
struct DiffQ {
    from: String,
    to: String,
}

async fn diff_sql(State(st): State<AppState>, _u: User, Path(id): Path<i64>, Query(q): Query<DiffQ>) -> ApiResult<Json<Value>> {
    let proj = load_project(&st, id).await?;
    if proj.commit.is_none() {
        return Err(conflict("project not synced"));
    }
    let dir = project_dir(&st, id, &proj.path);
    let dir2 = dir.clone();
    let spec = format!("{}..{}", q.from, q.to);
    let v = engine(&st, dir, move |p| Box::pin(async move {
        let d = p.diff_versions(&spec).await?;
        let head = p.load(p.working_tree()).await?;
        // Node id -> SQL at the version's commit; empty when the version has no commit or it can't be loaded.
        let commit_of = |name: &str| head.versions.iter().find(|v| v.name == name).map(|v| v.commit.clone()).unwrap_or_default();
        let mut maps: Vec<HashMap<String, String>> = vec![];
        for name in [&d.from, &d.to] {
            let c = commit_of(name);
            let mut m = HashMap::new();
            if !c.is_empty() {
                // Version commits are short prefixes; p.at needs a full ref.
                let full = std::process::Command::new("git").arg("-C").arg(&dir2).args(["rev-parse", "--verify", &format!("{c}^{{commit}}")]).output().ok()
                    .filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or(c);
                let l = p.load(p.at(&full)?).await?;
                for (nid, n) in &l.schema.nodes {
                    if let Some(s) = l.schema.statements.get(n.stmt) {
                        m.insert(nid.clone(), s.sql.clone());
                    }
                }
            }
            maps.push(m);
        }
        let row = |node: &String, change: &str| json!({
            "node": node, "change": change, "from_sql": maps[0].get(node), "to_sql": maps[1].get(node),
        });
        let mut out: Vec<Value> = vec![];
        out.extend(d.added.iter().map(|n| row(n, "added")));
        out.extend(d.changed.iter().map(|n| row(n, "changed")));
        out.extend(d.removed.iter().map(|n| row(n, "removed")));
        Ok(Value::Array(out))
    })).await.map_err(EngineError)?;
    Ok(Json(v))
}
