use crate::*;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use rizome::app::{DesiredOptions, PlanOptions};
use serde::Deserialize;
use std::collections::BTreeSet;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/targets/{id}/plans", get(list).post(create))
        .route("/plans/{id}", get(show))
        .route("/plans/{id}/approve", post(approve))
        .route("/plans/{id}/apply", post(apply))
}

const SELECT: &str = "SELECT json_build_object('id', p.id, 'target_id', p.target_id, 'target_name', t.name, 'to', p.\"to\", 'commit', p.commit, 'profile', p.profile, \
    'status', p.status, 'created_by', cu.email, 'created_at', p.created_at, 'approved_by', au.email, 'approved_at', p.approved_at, \
    'applied_at', p.applied_at, 'errors', p.errors, 'result', p.result, 'apply_result', p.apply_result, 'approved_hazards', p.approved_hazards, 'log', p.log)::jsonb \
    FROM plans p JOIN targets t ON t.id = p.target_id JOIN users cu ON cu.id = p.created_by LEFT JOIN users au ON au.id = p.approved_by";

async fn plan_json(st: &AppState, id: i64) -> ApiResult<Value> {
    let (v,): (Value,) = sqlx::query_as(&format!("{SELECT} WHERE p.id = $1")).bind(id).fetch_one(&st.db).await?;
    Ok(v)
}

async fn list(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<Json<Vec<Value>>> {
    u.require("viewer")?;
    let rows: Vec<(Value,)> = sqlx::query_as(&format!("{SELECT} WHERE p.target_id = $1 ORDER BY p.id DESC")).bind(id).fetch_all(&st.db).await?;
    Ok(Json(rows.into_iter().map(|r| r.0).collect()))
}

async fn show(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    u.require("viewer")?;
    Ok(Json(plan_json(&st, id).await?))
}

/// Removes the URL and its password from one piece of error text.
fn scrub_str(s: &str, url: &str) -> String {
    let mut s = s.replace(url, "<target-url>");
    if let Some(pw) = url.split_once("://").and_then(|(_, r)| r.split_once('@')).and_then(|(cred, _)| cred.split_once(':')).map(|(_, p)| p) {
        if !pw.is_empty() {
            s = s.replace(pw, "***");
        }
    }
    s
}

/// Scrubs message/fix of every entry of an errors array, in place.
fn scrub_errs(v: &mut Value, url: &str) {
    for e in v.as_array_mut().into_iter().flatten() {
        for k in ["message", "fix"] {
            if let Some(slot) = e.get_mut(k) {
                if let Some(t) = slot.as_str() {
                    *slot = Value::String(scrub_str(t, url));
                }
            }
        }
    }
}

fn scrub(mut v: Value, url: &str) -> Value {
    scrub_errs(&mut v, url);
    v
}

/// Plan result: drops `target` (holds the URL), scrubs only error text; sql etc. stay untouched.
fn scrub_result(mut v: Value, url: &str) -> Value {
    if let Some(o) = v.as_object_mut() {
        o.remove("target");
    }
    if let Some(e) = v.get_mut("errors") {
        scrub_errs(e, url);
    }
    if let Some(e) = v.get_mut("plan").and_then(|p| p.get_mut("errors")) {
        scrub_errs(e, url);
    }
    v
}

/// x.y.z with numeric parts.
fn is_semver(s: &str) -> bool {
    let p: Vec<&str> = s.split('.').collect();
    p.len() == 3 && p.iter().all(|x| x.parse::<u64>().is_ok())
}

/// Version refs are kept; anything else is pinned to a commit SHA of the project checkout.
async fn resolve_to(st: &AppState, pid: i64, to: &str) -> ApiResult<String> {
    if to.starts_with('-') {
        return Err(bad_request("invalid 'to'"));
    }
    if to.rsplit_once('/').is_some_and(|(_, v)| is_semver(v)) {
        return Ok(to.to_string());
    }
    let root = st.data_dir.join("projects").join(pid.to_string());
    let out = tokio::process::Command::new("git").arg("-C").arg(&root).args(["rev-parse", "--verify", "--end-of-options"])
        .arg(format!("{to}^{{commit}}")).output().await
        .map_err(|e| bad_request(format!("cannot run git: {e}")))?;
    let sha = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !out.status.success() || sha.is_empty() {
        return Err(bad_request(format!("cannot resolve '{to}' to a commit")));
    }
    Ok(sha)
}

/// Appends a timestamped line to the plan's run log. Callers must pass scrubbed text.
async fn log(db: &PgPool, plan_id: i64, line: &str) {
    let q = sqlx::query("UPDATE plans SET log = log || to_char(now(),'HH24:MI:SS') || ' ' || $2 || E'\\n' WHERE id=$1")
        .bind(plan_id).bind(line).execute(db).await;
    if let Err(e) = q {
        eprintln!("plan {plan_id} log failed: {e}");
    }
}

/// First error message of a scrubbed errors array.
fn first_msg(errors: &Value) -> String {
    errors.get(0).and_then(|e| e["message"].as_str()).unwrap_or("unknown error").to_string()
}

/// MV-9: admins always may apply; operators only if listed in target_appliers.
#[derive(Deserialize)]
struct CreateReq {
    to: String,
}

async fn create(State(st): State<AppState>, u: User, Path(tid): Path<i64>, Json(req): Json<CreateReq>) -> ApiResult<Json<Value>> {
    u.require("operator")?;
    let (pid, path, commit, url_enc, profile, sync_failed): (i64, String, Option<String>, String, String, bool) = sqlx::query_as(
        "SELECT p.id, p.path, p.commit, t.url_enc, t.profile, p.sync_error IS NOT NULL FROM targets t JOIN projects p ON p.id = t.project_id WHERE t.id = $1",
    ).bind(tid).fetch_one(&st.db).await?;
    if !crate::targets::may_apply(&st, &u, tid).await? {
        return Err(forbidden("you are not on this target's apply list"));
    }
    if sync_failed {
        return Err(conflict("project sync failed; fix and sync again"));
    }
    let url = decrypt(&st.key, &url_enc)?;
    let commit = commit.ok_or_else(|| conflict("project not synced"))?;
    let to = if req.to.is_empty() { commit.clone() } else { resolve_to(&st, pid, &req.to).await? };
    let (id,): (i64,) = sqlx::query_as("INSERT INTO plans (target_id, \"to\", commit, profile, status, created_by) VALUES ($1,$2,$3,$4,'pending',$5) RETURNING id")
        .bind(tid).bind(&to).bind(&commit).bind(&profile).bind(u.id).fetch_one(&st.db).await?;
    audit(&st.db, Some(&u), "plan_create", Some(pid), Some(tid), json!({"to": to, "commit": commit})).await;

    let st2 = st.clone();
    tokio::spawn(async move {
        log(&st2.db, id, &format!("building plan to {to} at {commit}")).await;
        let o = PlanOptions {
            desired: DesiredOptions { to, profile, ..Default::default() },
            db: url.clone(),
            allow_hazards: vec!["all".into()],
            ..Default::default()
        };
        let r = engine(&st2, project_dir(&st2, pid, &path), move |p| Box::pin(async move { p.plan(o).await })).await;
        let (status, errors, result) = match r {
            Err(e) => {
                let errs = scrub(errors_json(&e), &url);
                log(&st2.db, id, &format!("plan failed: {}", first_msg(&errs))).await;
                ("failed", errs, None)
            }
            Ok(r) => {
                let status = if r.errors.is_empty() { "ready" } else { "blocked" };
                match serde_json::to_value(&r) {
                    // Never store unscrubbed text: if the result can't be serialized, the plan fails.
                    Err(_) => {
                        let errs = json!([{"code": "INTERNAL", "message": "cannot serialize plan result"}]);
                        log(&st2.db, id, "plan failed: cannot serialize plan result").await;
                        ("failed", errs, None)
                    }
                    Ok(v) => {
                        let res = scrub_result(v, &url);
                        if r.errors.is_empty() {
                            let n = res["plan"]["steps"].as_array().map_or(0, |a| a.len());
                            let h = res["plan"]["hazards"].as_array().map_or(0, |a| a.len());
                            log(&st2.db, id, &format!("plan ready: {n} changes, {h} hazards")).await;
                        } else {
                            log(&st2.db, id, &format!("plan blocked: {}", first_msg(&scrub(errors_json(&r.errors), &url)))).await;
                        }
                        (status, json!([]), Some(res))
                    }
                }
            }
        };
        let q = sqlx::query("UPDATE plans SET status=$2, errors=$3, result=$4 WHERE id=$1")
            .bind(id).bind(status).bind(errors).bind(result).execute(&st2.db).await;
        if let Err(e) = q {
            eprintln!("plan {id} update failed: {e}");
        } else if status == "ready" {
            let tname: String = sqlx::query_scalar("SELECT name FROM targets WHERE id=$1").bind(tid).fetch_one(&st2.db).await.unwrap_or_default();
            let (pname, email, h): (String, String, i64) = sqlx::query_as(
                "SELECT pr.name, COALESCE(u.email, ''), (CASE WHEN jsonb_typeof(p.result->'plan'->'hazards') = 'array' THEN jsonb_array_length(p.result->'plan'->'hazards') ELSE 0 END)::bigint \
                 FROM plans p JOIN targets t ON t.id = p.target_id JOIN projects pr ON pr.id = t.project_id LEFT JOIN users u ON u.id = p.created_by WHERE p.id = $1",
            ).bind(id).fetch_one(&st2.db).await.unwrap_or_default();
            let body = format!("{pname} → {tname} · created by {email} · {h} hazards");
            crate::notifications::notify(&st2, "approval_needed", Some(pid), Some(tid), Some(id), &format!("Plan #{id} for {tname} needs approval"), &body).await;
        }
    });
    Ok(Json(plan_json(&st, id).await?))
}

#[derive(Deserialize)]
struct ApproveReq {
    #[serde(default)]
    hazards: Vec<String>,
    confirm_target: Option<String>,
}

async fn approve(State(st): State<AppState>, u: User, Path(id): Path<i64>, Json(req): Json<ApproveReq>) -> ApiResult<Json<Value>> {
    u.require("operator")?;
    let (status, created_by, result, tname, req_appr, pid, tid, commit): (String, i64, Option<Value>, String, bool, i64, i64, Option<String>) = sqlx::query_as(
        "SELECT p.status, p.created_by, p.result, t.name, t.require_approval, t.project_id, t.id, p.commit FROM plans p JOIN targets t ON t.id = p.target_id WHERE p.id = $1",
    ).bind(id).fetch_one(&st.db).await?;
    if status != "ready" {
        return Err(conflict(format!("plan is {status}, only a ready plan can be approved")));
    }
    let need: BTreeSet<String> = result.as_ref().and_then(|r| r["plan"]["hazards"].as_array()).into_iter().flatten()
        .filter_map(|h| h["type"].as_str().map(String::from)).collect();
    let have: BTreeSet<String> = req.hazards.iter().cloned().collect();
    let missing: Vec<&String> = need.difference(&have).collect();
    if !missing.is_empty() {
        return Err(bad_request(format!("missing hazard approvals: {}", missing.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", "))));
    }
    if need.contains("DELETES_DATA") && req.confirm_target.as_deref() != Some(tname.as_str()) {
        return Err(bad_request("confirm_target must equal the target name to approve DELETES_DATA"));
    }
    if req_appr && u.id == created_by {
        return Err(forbidden("this target requires approval by someone other than the plan's creator"));
    }
    let n = sqlx::query("UPDATE plans SET status='approved', approved_by=$2, approved_at=now(), approved_hazards=$3 WHERE id=$1 AND status='ready'")
        .bind(id).bind(u.id).bind(json!(need)).execute(&st.db).await?.rows_affected();
    if n == 0 {
        return Err(conflict("plan changed, reload"));
    }
    audit(&st.db, Some(&u), "plan_approve", Some(pid), Some(tid), json!({"plan_id": id, "hazards": need, "commit": commit})).await;
    log(&st.db, id, &format!("approved by {}", u.email)).await;
    Ok(Json(plan_json(&st, id).await?))
}

async fn apply(State(st): State<AppState>, u: User, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    u.require("operator")?;
    let (status, to, commit, result, hz, tid, pid, path, url_enc, profile, req_appr, created_by, approved_by): (String, String, Option<String>, Option<Value>, Option<Value>, i64, i64, String, String, String, bool, i64, Option<i64>) = sqlx::query_as(
        "SELECT p.status, p.\"to\", p.commit, p.result, p.approved_hazards, t.id, t.project_id, pr.path, t.url_enc, p.profile, t.require_approval, p.created_by, p.approved_by \
         FROM plans p JOIN targets t ON t.id = p.target_id JOIN projects pr ON pr.id = t.project_id WHERE p.id = $1",
    ).bind(id).fetch_one(&st.db).await?;
    if !crate::targets::may_apply(&st, &u, tid).await? {
        return Err(forbidden("you are not on this target's apply list"));
    }
    if status != "approved" {
        return Err(conflict(format!("plan is {status}, only an approved plan can be applied")));
    }
    if req_appr && approved_by == Some(created_by) {
        return Err(forbidden("this target requires approval by someone other than the plan's creator"));
    }
    let url = decrypt(&st.key, &url_enc)?;
    // Atomic claim: approved -> applying; the unique index plans_one_applying allows one per target.
    let claim = sqlx::query("UPDATE plans SET status='applying' WHERE id=$1 AND status='approved'").bind(id).execute(&st.db).await;
    match claim {
        Ok(r) if r.rows_affected() == 0 => return Err(conflict("plan changed, reload")),
        Ok(_) => {}
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => return Err(conflict("another apply is running on this target")),
        Err(e) => return Err(e.into()),
    }
    audit(&st.db, Some(&u), "apply_start", Some(pid), Some(tid), json!({"plan_id": id, "commit": commit})).await;

    let hazards: Vec<String> = hz.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    log(&st.db, id, &format!("apply started by {}, hazards approved: {}", u.email, if hazards.is_empty() { "none".into() } else { hazards.join(", ") })).await;
    let result_steps = result.as_ref().and_then(|v| v["plan"]["steps"].as_array()).map_or(0, |a| a.len());
    let st2 = st.clone();
    tokio::spawn(async move {
        let dir = st2.data_dir.join("plans");
        let file = dir.join(format!("{id}-{:016x}.json", rand::random::<u64>()));
        let wrote = std::fs::create_dir_all(&dir).and_then(|_| {
            use std::io::Write;
            use std::os::unix::fs::OpenOptionsExt;
            std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&file)?
                .write_all(result.map(|r| r.to_string()).unwrap_or_default().as_bytes())
        });
        let r = match wrote {
            Err(e) => Err(format!("cannot write reviewed plan: {e}")),
            Ok(()) => {
                let o = PlanOptions {
                    desired: DesiredOptions { to, profile, ..Default::default() },
                    db: url.clone(),
                    allow_hazards: hazards,
                    reviewed: file.to_string_lossy().into_owned(),
                    approve: true,
                    ..Default::default()
                };
                Ok(engine(&st2, project_dir(&st2, pid, &path), move |p| Box::pin(async move { p.apply(o, "rizome-cloud apply").await })).await)
            }
        };
        let _ = std::fs::remove_file(&file);
        let (applied, errors) = match r {
            Err(m) => (false, json!([{"code": "INTERNAL", "message": m}])),
            Ok(Err(e)) => (false, scrub(errors_json(&e), &url)),
            Ok(Ok(r)) => (r.applied, scrub(errors_json(&r.plan.errors), &url)),
        };
        let count = errors.as_array().map_or(0, |a| a.len());
        if applied {
            let n = result_steps;
            log(&st2.db, id, &format!("applied {n} steps")).await;
        }
        for e in errors.as_array().into_iter().flatten() {
            log(&st2.db, id, &format!("apply failed: {}", e["message"].as_str().unwrap_or("unknown error"))).await;
        }
        let q = sqlx::query("UPDATE plans SET status=$2, apply_result=$3, applied_at=now() WHERE id=$1")
            .bind(id).bind(if applied { "applied" } else { "apply_failed" }).bind(json!({"applied": applied, "errors": errors}))
            .execute(&st2.db).await;
        if let Err(e) = q {
            eprintln!("plan {id} apply update failed: {e}");
        }
        audit(&st2.db, Some(&u), "apply_done", Some(pid), Some(tid), json!({"plan_id": id, "applied": applied, "errors_count": count, "commit": commit})).await;
        let tname: String = sqlx::query_scalar("SELECT name FROM targets WHERE id=$1").bind(tid).fetch_one(&st2.db).await.unwrap_or_default();
        let pname: String = sqlx::query_scalar("SELECT name FROM projects WHERE id=$1").bind(pid).fetch_one(&st2.db).await.unwrap_or_default();
        if applied {
            crate::notifications::notify(&st2, "apply_done", Some(pid), Some(tid), Some(id), &format!("Applied plan #{id} to {tname}"), &format!("{pname} → {tname}")).await;
        } else {
            let code = errors[0]["code"].as_str().unwrap_or("UNKNOWN");
            crate::notifications::notify(&st2, "apply_failed", Some(pid), Some(tid), Some(id), &format!("Apply of plan #{id} to {tname} failed"), &format!("{pname} → {tname} · {code}")).await;
        }
    });
    Ok(Json(plan_json(&st, id).await?))
}
