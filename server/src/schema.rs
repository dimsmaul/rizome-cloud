//! Read-only schema views of a synced project (graph, node card, registry, version diff, ERD, commits).

use crate::projects::{load_project, ProjectRow};
use crate::{conflict, engine, err, project_dir, ApiResult, AppState, EngineError, User};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use rizome::app::DesiredOptions;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/projects/{id}/graph", get(graph))
        .route("/projects/{id}/nodes", get(nodes))
        .route("/projects/{id}/nodes/{node}", get(node))
        .route("/projects/{id}/nodes/{node}/targets", get(node_targets))
        .route("/projects/{id}/registry", get(registry))
        .route("/projects/{id}/profiles/{name}/resolution", get(resolution))
        .route("/projects/{id}/versions/diff", get(diff))
        .route("/projects/{id}/erd", get(erd))
        .route("/projects/{id}/commits", get(commits))
}

/// Process-wide response cache keyed by project:commit:endpoint:params (a new commit is a new key).
static CACHE: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();

fn cache_get(k: &str) -> Option<Value> {
    CACHE.get_or_init(Default::default).lock().ok()?.get(k).cloned()
}

fn cache_put(k: String, v: &Value) {
    if let Ok(mut c) = CACHE.get_or_init(Default::default).lock() {
        if c.len() > 500 {
            c.clear(); // ponytail: wholesale clear, LRU if churn matters
        }
        c.insert(k, v.clone());
    }
}

fn cache_key(id: i64, p: &ProjectRow, endpoint: &str, params: &str) -> String {
    format!("{id}:{}:{}:{endpoint}:{params}", p.commit.as_deref().unwrap_or(""), p.path)
}

/// The project row and its folder; 409 until the first successful sync.
async fn synced(st: &AppState, id: i64) -> ApiResult<(ProjectRow, std::path::PathBuf)> {
    let p = load_project(st, id).await?;
    if p.commit.is_none() {
        return Err(conflict("project not synced"));
    }
    let dir = project_dir(st, id, &p.path);
    Ok((p, dir))
}

#[derive(Deserialize)]
struct ProfileQ {
    #[serde(default)]
    profile: String,
}

async fn graph(State(st): State<AppState>, _u: User, Path(id): Path<i64>, Query(q): Query<ProfileQ>) -> ApiResult<Json<Value>> {
    let (proj, dir) = synced(&st, id).await?;
    let key = cache_key(id, &proj, "graph", &q.profile);
    if let Some(v) = cache_get(&key) {
        return Ok(Json(v));
    }
    let v = engine(&st, dir, move |p| Box::pin(async move {
        let d = if q.profile.is_empty() { None } else {
            Some(p.resolve_desired(&DesiredOptions { profile: q.profile, ..Default::default() }).await?)
        };
        let loaded;
        let l = match &d {
            Some(d) => &d.loaded,
            None => { loaded = p.load(p.working_tree()).await?; &loaded }
        };
        let ok = |id: &str| d.as_ref().is_none_or(|d| d.keeps(id));
        let nodes: Vec<Value> = l.tree.nodes.iter().filter(|(i, _)| ok(i)).map(|(i, n)| json!({
            "id": i, "kind": n.kind, "feature": n.feature, "parent": n.parent, "hash": n.hash,
            "iface": n.iface, "online": n.online, "file": n.pos.file, "line": n.pos.line,
        })).collect();
        let edges: Vec<Value> = l.tree.nodes.iter().filter(|(i, _)| ok(i))
            .flat_map(|(i, n)| n.uses.iter().filter(|u| ok(u) && l.tree.nodes.contains_key(*u)).map(move |u| json!({"from": i, "to": u})))
            .collect();
        Ok(json!({"nodes": nodes, "edges": edges}))
    })).await.map_err(EngineError)?;
    cache_put(key, &v);
    Ok(Json(v))
}

async fn nodes(State(st): State<AppState>, _u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let (proj, dir) = synced(&st, id).await?;
    let key = cache_key(id, &proj, "nodes", "");
    if let Some(v) = cache_get(&key) {
        return Ok(Json(v));
    }
    let v = engine(&st, dir, |p| Box::pin(async move {
        let l = p.load(p.working_tree()).await?;
        Ok(Value::Array(l.tree.nodes.iter().map(|(i, n)| json!({
            "id": i, "kind": n.kind, "feature": n.feature, "hash": n.hash, "file": n.pos.file, "line": n.pos.line,
        })).collect()))
    })).await.map_err(EngineError)?;
    cache_put(key, &v);
    Ok(Json(v))
}

async fn node(State(st): State<AppState>, _u: User, Path((id, node)): Path<(i64, String)>) -> ApiResult<Json<Value>> {
    let (_, dir) = synced(&st, id).await?;
    let v = engine(&st, dir, move |p| Box::pin(async move {
        match p.show(&node).await {
            Ok(card) => Ok(serde_json::to_value(card).unwrap_or(Value::Null)),
            // A removed node has no card but still has history.
            Err(e) if e.first().is_some_and(|x| x.code == "UNKNOWN_NODE") => {
                let mut v = serde_json::to_value(p.log(&node).await?).unwrap_or(Value::Null);
                v["node"] = json!(node);
                v["removed"] = json!(true);
                Ok(v)
            }
            Err(e) => Err(e),
        }
    })).await.map_err(EngineError)?;
    Ok(Json(v))
}

/// Per target: does it have this node at the synced tree's hash? Sequential; a failing target is "unreachable" (no error text, it may carry the URL).
async fn node_targets(State(st): State<AppState>, u: User, Path((id, node)): Path<(i64, String)>) -> ApiResult<Json<Value>> {
    let Json(all) = nodes(State(st.clone()), u, Path(id)).await?;
    let desired = all.as_array().and_then(|a| a.iter().find(|n| n["id"] == node.as_str())).and_then(|n| n["hash"].as_str().map(String::from));
    let desired = desired.ok_or_else(crate::not_found)?;
    let (_, dir) = synced(&st, id).await?;
    let rows: Vec<(i64, String, String, String)> = sqlx::query_as("SELECT id, name, environment, url_enc FROM targets WHERE project_id = $1 ORDER BY name")
        .bind(id).fetch_all(&st.db).await?;
    let mut urls = Vec::new();
    for (_, _, _, enc) in &rows {
        urls.push(crate::decrypt(&st.key, enc)?);
    }
    let node2 = node.clone();
    let applied: Vec<Option<Option<String>>> = engine(&st, dir, move |p| Box::pin(async move {
        let mut out = Vec::new();
        for url in urls {
            out.push(p.hashes(&url).await.ok().map(|h| h.into_iter().find(|r| r.node == node2).map(|r| r.hash)));
        }
        Ok(out)
    })).await.map_err(EngineError)?;
    let v: Vec<Value> = rows.into_iter().zip(applied).map(|((tid, name, env, _), a)| {
        let (hash, status) = match a {
            None => (None, "unreachable"),
            Some(None) => (None, "missing"),
            Some(Some(h)) if h == desired => (Some(h), "in sync"),
            Some(Some(h)) => (Some(h), "differs"),
        };
        json!({"target_id": tid, "name": name, "environment": env, "hash": hash, "status": status})
    }).collect();
    Ok(Json(Value::Array(v)))
}

async fn registry(State(st): State<AppState>, _u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let (proj, dir) = synced(&st, id).await?;
    let key = cache_key(id, &proj, "registry", "");
    // Only versions/profiles are cached; targets change with every status check.
    let mut v = match cache_get(&key) {
        Some(v) => v,
        None => {
            let mut v = engine(&st, dir, |p| Box::pin(async move {
                let l = p.load(p.working_tree()).await?;
                let versions: Vec<Value> = l.versions.iter().map(|v| json!({
                    "name": v.name, "profile": v.profile, "profile_revision": v.profile_revision, "created": v.created,
                    "created_by": v.created_by, "commit": v.commit, "snapshot": v.snapshot, "node_count": v.nodes.len(),
                })).collect();
                let mut profiles = vec![];
                for name in l.profiles.keys() {
                    // ponytail: one full resolve per profile; cache if projects get many profiles.
                    profiles.push(match p.resolve_desired(&DesiredOptions { profile: name.clone(), ..Default::default() }).await {
                        Ok(d) => json!({"name": name, "node_count": d.hashes.len()}),
                        Err(e) => json!({"name": name, "node_count": null, "error": e.first().map(|x| x.msg.clone())}),
                    });
                }
                Ok(json!({"versions": versions, "profiles": profiles}))
            })).await.map_err(EngineError)?;
            v["commit"] = json!(proj.commit);
            cache_put(key, &v);
            v
        }
    };
    let rows: Vec<(i64, String, String, String, Option<Value>)> =
        sqlx::query_as("SELECT id, name, environment, profile, status FROM targets WHERE project_id = $1 ORDER BY name")
            .bind(id).fetch_all(&st.db).await?;
    let len = |s: &Value, k: &str| s[k].as_array().map_or(0, |a| a.len());
    v["targets"] = rows.into_iter().map(|(tid, name, environment, profile, status)| {
        let s = status.unwrap_or(Value::Null);
        json!({
            "id": tid, "name": name, "environment": environment, "profile": profile,
            "version": s["current"]["version"], "snapshot": s["current"]["snapshot"],
            "drift_count": len(&s, "drift"), "pending_count": len(&s, "pending"), "checked_at": s["checked_at"],
            "error": s["error"],
        })
    }).collect();
    Ok(Json(v))
}

async fn resolution(State(st): State<AppState>, _u: User, Path((id, name)): Path<(i64, String)>) -> ApiResult<Json<Value>> {
    let (_, dir) = synced(&st, id).await?;
    let v = engine(&st, dir, move |p| Box::pin(async move {
        let (res, errors) = p.resolve(&[name]).await?;
        Ok(json!({"resolution": res.first(), "errors": errors}))
    })).await.map_err(EngineError)?;
    Ok(Json(v))
}

#[derive(Deserialize)]
struct DiffQ {
    from: String,
    to: String,
}

async fn diff(State(st): State<AppState>, _u: User, Path(id): Path<i64>, Query(q): Query<DiffQ>) -> ApiResult<Json<Value>> {
    let (proj, dir) = synced(&st, id).await?;
    let spec = format!("{}..{}", q.from, q.to);
    let key = cache_key(id, &proj, "diff", &spec);
    if let Some(v) = cache_get(&key) {
        return Ok(Json(v));
    }
    let d = engine(&st, dir, move |p| Box::pin(async move { p.diff_versions(&spec).await })).await.map_err(EngineError)?;
    let v = serde_json::to_value(d).unwrap_or(Value::Null);
    cache_put(key, &v);
    Ok(Json(v))
}

async fn erd(State(st): State<AppState>, _u: User, Path(id): Path<i64>, Query(q): Query<ProfileQ>) -> ApiResult<Json<Value>> {
    let (proj, dir) = synced(&st, id).await?;
    let key = cache_key(id, &proj, "erd", &q.profile);
    if let Some(v) = cache_get(&key) {
        return Ok(Json(v));
    }
    let m = engine(&st, dir, move |p| Box::pin(async move {
        let t = if q.profile.is_empty() { p.load(p.working_tree()).await?.tree } else {
            let d = p.resolve_desired(&DesiredOptions { profile: q.profile, ..Default::default() }).await?;
            let keep = d.keep.clone();
            let mut t = d.loaded.tree;
            t.nodes.retain(|i, _| keep.as_ref().is_none_or(|k| k.contains(i)));
            t.order.retain(|i| t.nodes.contains_key(i));
            t
        };
        Ok(rizome::app::erd(&t))
    })).await.map_err(EngineError)?;
    let v = json!({"mermaid": m});
    cache_put(key, &v);
    Ok(Json(v))
}

async fn commits(State(st): State<AppState>, _u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    let (_, dir) = synced(&st, id).await?;
    let fail = |m: String| err(StatusCode::INTERNAL_SERVER_ERROR, "GIT", m);
    let mut cmd = tokio::process::Command::new("git");
    cmd.arg("-C").arg(&dir).args(["log", "-50", "--format=%H%x1f%an%x1f%aI%x1f%s", "--shortstat", "--", "."]).kill_on_drop(true);
    let out = tokio::time::timeout(std::time::Duration::from_secs(30), cmd.output()).await
        .map_err(|_| fail("git log timed out after 30s".into()))?
        .map_err(|e| fail(format!("git: {e}")))?;
    if !out.status.success() {
        return Err(fail(String::from_utf8_lossy(&out.stderr).trim().to_string()));
    }
    // commit lines contain \x1f; a following " N files changed, ..." line (absent for empty diffs) gives `changes`
    let mut rows: Vec<Value> = Vec::new();
    for l in String::from_utf8_lossy(&out.stdout).lines() {
        if l.contains('\x1f') {
            let mut f = l.splitn(4, '\x1f');
            if let (Some(sha), Some(author), Some(date), Some(subject)) = (f.next(), f.next(), f.next(), f.next()) {
                rows.push(json!({"sha": sha, "author": author, "date": date, "subject": subject, "changes": 0}));
            }
        } else if l.contains(" changed") {
            let n = l.split_whitespace().next().and_then(|n| n.parse::<i64>().ok()).unwrap_or(0);
            if let Some(r) = rows.last_mut() {
                r["changes"] = json!(n);
            }
        }
    }
    Ok(Json(Value::Array(rows)))
}
