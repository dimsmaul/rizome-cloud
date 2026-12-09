//! UI end-to-end checks for Rizome Cloud, driving headless Chrome with chromiumoxide.
//!
//! Needs: the backend on BASE (default http://127.0.0.1:8080) serving web/dist, the seeded
//! admin, op@rizome.local (operator, not an applier on ui-dev), and the users and target the
//! earlier UI run created: ui-op@rizome.local (operator, applier on ui-dev),
//! ui-viewer@rizome.local (viewer), and target "ui-dev" (id TARGET) with require_approval on.
//! The demo repo must have commit NICKNAME ("add nickname") before a branch head that reverts it,
//! so planning back to the head drops a column (DELETES_DATA).

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chromiumoxide::cdp::js_protocol::runtime::EventExceptionThrown;
use chromiumoxide::browser::{Browser, BrowserConfig};
use chromiumoxide::Page;
use futures::StreamExt;
use serde_json::Value;

type R<T = ()> = Result<T, String>;

const TARGET: u32 = 3;
const TARGET_NAME: &str = "ui-dev";
const NICKNAME: &str = "347f040";
const ADMIN: (&str, &str) = ("admin@rizome.local", "admin12345");
const OP: (&str, &str) = ("op@rizome.local", "op123456");
const UI_OP: (&str, &str) = ("ui-op@rizome.local", "uiop12345");
const VIEWER: (&str, &str) = ("ui-viewer@rizome.local", "viewer12345");

struct T {
    page: Page,
    base: String,
    /// uncaught page exceptions (Runtime.exceptionThrown)
    errors: Arc<Mutex<Vec<String>>>,
}

fn e(x: impl std::fmt::Display) -> String {
    x.to_string()
}

impl T {
    async fn goto(&self, path: &str) -> R {
        self.page.goto(format!("{}{}", self.base, path)).await.map_err(e)?;
        Ok(())
    }

    async fn js(&self, f: &str) -> R<Value> {
        // undefined results carry no value: treat them as null
        Ok(self.page.evaluate_function(f).await.map_err(e)?.value().cloned().unwrap_or(Value::Null))
    }

    /// Polls the JS function body `cond` (returns truthy) until it holds or `secs` pass.
    async fn wait(&self, cond: &str, what: &str, secs: u64) -> R {
        let f = format!("() => {{ try {{ return !!({cond}) }} catch (e) {{ return false }} }}");
        let end = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < end {
            if self.js(&f).await? == Value::Bool(true) {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        Err(format!("timed out waiting for {what}"))
    }

    /// JS expression: the visible button whose text is exactly `text`, or null.
    fn btn_js(text: &str) -> String {
        format!(
            "[...document.querySelectorAll('button')].find(b => b.innerText.trim() === {} && b.offsetParent !== null)",
            serde_json::to_string(text).unwrap()
        )
    }

    async fn has_btn(&self, text: &str) -> R<bool> {
        Ok(self.js(&format!("() => !!({})", Self::btn_js(text))).await? == Value::Bool(true))
    }

    async fn btn_enabled(&self, text: &str) -> R<bool> {
        let v = self.js(&format!("() => {{ const b = {}; return b ? !b.disabled : null }}", Self::btn_js(text))).await?;
        v.as_bool().ok_or_else(|| format!("no button {text:?}"))
    }

    /// Clicks the button with this text using a real mouse event (Radix needs pointer events).
    async fn click_btn(&self, text: &str) -> R {
        self.wait(&Self::btn_js(text), &format!("button {text:?}"), 15).await?;
        self.js(&format!("() => {}.setAttribute('data-e2e', 'x')", Self::btn_js(text))).await?;
        let el = self.page.find_element("[data-e2e=x]").await.map_err(e)?;
        el.click().await.map_err(e)?;
        self.js("() => document.querySelectorAll('[data-e2e]').forEach(x => x.removeAttribute('data-e2e'))").await?;
        Ok(())
    }

    async fn click(&self, css: &str) -> R {
        self.page.find_element(css).await.map_err(e)?.click().await.map_err(e)?;
        Ok(())
    }

    async fn type_into(&self, css: &str, text: &str) -> R {
        self.wait(&format!("document.querySelector({})", serde_json::to_string(css).unwrap()), css, 15).await?;
        self.page.find_element(css).await.map_err(e)?.click().await.map_err(e)?.type_str(text).await.map_err(e)?;
        Ok(())
    }

    /// Types `text` into the input and checks the field really holds it, retrying: keystrokes sent
    /// while the page is still settling are sometimes dropped (seen on /login).
    async fn fill(&self, css: &str, text: &str) -> R {
        let q = serde_json::to_string(css).unwrap();
        for _ in 0..5 {
            self.type_into(css, text).await?;
            tokio::time::sleep(Duration::from_millis(200)).await;
            let v = self.js(&format!("() => document.querySelector({q}).value")).await?;
            if v.as_str() == Some(text) {
                return Ok(());
            }
            self.js(&format!("() => {{ const i = document.querySelector({q}); i.focus(); i.select() }}")).await?;
        }
        let st = self.js("() => document.activeElement.outerHTML.slice(0,80) + ' | ' + document.hasFocus() + ' | ' + document.querySelector('#email').outerHTML + ' | ' + document.visibilityState").await?;
        Err(format!("could not type into {css}: {st}"))
    }

    async fn text(&self) -> R<String> {
        Ok(self.js("() => document.body.innerText").await?.as_str().unwrap_or("").to_string())
    }

    async fn login(&self, (email, pw): (&str, &str)) -> R {
        // a non-SPA page on our origin: logging out here avoids the SPA redirecting away from /login
        self.page.goto("about:blank").await.map_err(e)?;
        self.goto("/api/me").await?;
        self.js("async () => { await fetch('/api/auth/logout', {method: 'POST', credentials: 'include'}); return 1 }").await?;
        self.goto("/login").await?;
        // typing before the app's own /api/me check settles loses the input
        self.wait("performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/me') && r.responseEnd > 0)", "/api/me to settle", 15).await?;
        self.fill("#email", email).await?;
        self.fill("#password", pw).await?;
        self.click_btn("Sign in").await?;
        match self.wait("location.pathname === '/projects'", &format!("login as {email}"), 15).await {
            Err(err) => Err(format!("{err} [{}]", self.dump().await)),
            ok => ok,
        }
    }

    async fn dump(&self) -> String {
        self.js("() => location.href + ' :: ' + document.body.innerText.slice(0, 300) + ' :: email=' + (document.querySelector('#email')||{}).value").await.map(|v| v.to_string()).unwrap_or_default()
    }

    async fn plan_api(&self, id: u64) -> R<Value> {
        self.js(&format!("async () => (await fetch('/api/plans/{id}', {{credentials: 'include'}})).json()")).await
    }

    async fn wait_status(&self, id: u64, want: &[&str], secs: u64) -> R<String> {
        let end = Instant::now() + Duration::from_secs(secs);
        loop {
            let s = self.plan_api(id).await?["status"].as_str().unwrap_or("").to_string();
            if want.contains(&s.as_str()) {
                return Ok(s);
            }
            if Instant::now() > end {
                return Err(format!("plan {id}: status {s}, wanted {want:?}"));
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }

    /// Admin creates a plan for TARGET through the New plan dialog; returns its id once built.
    async fn new_plan(&self, to: &str) -> R<u64> {
        self.login(ADMIN).await?;
        self.goto(&format!("/targets/{TARGET}")).await?;
        self.click_btn("New plan").await?;
        if !to.is_empty() {
            self.type_into("#plan-to", to).await?;
        }
        self.click_btn("Create plan").await?;
        self.wait("/^\\/plans\\/\\d+$/.test(location.pathname)", "navigation to the new plan", 15).await?;
        let id: u64 = self.js("() => location.pathname.split('/').pop()").await?.as_str().unwrap_or("").parse().map_err(e)?;
        let s = self.wait_status(id, &["ready", "blocked", "failed"], 120).await?;
        if s != "ready" {
            return Err(format!("plan {id} is {s}: {}", self.plan_api(id).await?["result"]["errors"]));
        }
        Ok(id)
    }

    async fn open_plan(&self, id: u64) -> R {
        self.goto(&format!("/plans/{id}")).await?;
        self.wait("document.querySelector('h1') && document.querySelector('h1').innerText.includes('Plan #')", "plan page", 15).await
    }

    /// As UI_OP: approve plan `id` (checking every hazard box) and wait for "approved".
    async fn approve_as_ui_op(&self, id: u64) -> R {
        self.login(UI_OP).await?;
        self.open_plan(id).await?;
        self.js("() => document.querySelectorAll('[id^=hz-]').forEach(b => b.setAttribute('data-hz', '1'))").await?;
        let n = self.js("() => document.querySelectorAll('[data-hz]').length").await?.as_u64().unwrap_or(0);
        for i in 0..n {
            self.click(&format!("#hz-{i}")).await?;
        }
        self.wait(&format!("(b => b && !b.disabled)({})", Self::btn_js("Approve")), "Approve to enable", 10).await?;
        self.click_btn("Approve").await?;
        self.wait_status(id, &["approved"], 15).await.map(|_| ())
    }

    /// As UI_OP: apply an approved plan through the confirm dialog; returns the final status.
    async fn apply_as_ui_op(&self, id: u64) -> R<String> {
        self.login(UI_OP).await?;
        self.open_plan(id).await?;
        self.click_btn("Apply").await?;
        self.click_btn(&format!("Apply to {TARGET_NAME}")).await?;
        self.wait_status(id, &["applied", "apply_failed"], 180).await
    }
}

// ---- flows ----

/// MV-13: the creator cannot approve on a require_approval target; another operator can.
/// Then op@ (not an applier) cannot apply (UI disables, API 403); ui-op applies; run log shows.
async fn flow_approve_apply(t: &T) -> R<String> {
    let id = t.new_plan("").await?;
    // creator is admin: approve must be disabled with the hint
    t.open_plan(id).await?;
    t.wait(&T::btn_js("Approve"), "Approve button", 10).await?;
    if t.btn_enabled("Approve").await? {
        return Err("creator could approve on a require_approval target".into());
    }
    if !t.text().await?.contains("someone other than the plan creator") {
        return Err("creator hint missing".into());
    }
    t.approve_as_ui_op(id).await?;

    // operator not in appliers
    t.login(OP).await?;
    t.open_plan(id).await?;
    t.wait(&T::btn_js("Apply"), "Apply button for op@", 10).await?;
    if t.btn_enabled("Apply").await? {
        return Err("op@ (not an applier) has an enabled Apply button".into());
    }
    if !t.text().await?.contains("Not allowed to apply on this target") {
        return Err("not-an-applier note missing".into());
    }
    let code = t.js(&format!("async () => (await fetch('/api/plans/{id}/apply', {{method: 'POST', credentials: 'include'}})).status")).await?;
    if code != 403 {
        return Err(format!("API apply as op@ returned {code}, want 403"));
    }

    let s = t.apply_as_ui_op(id).await?;
    if s != "applied" {
        return Err(format!("plan {id} ended {s}: {}", t.plan_api(id).await?["apply_result"]));
    }
    t.open_plan(id).await?;
    t.wait("document.body.innerText.includes('Run log')", "Run log card", 10).await?;
    Ok(format!("plan #{id}: creator blocked, ui-op approved, op@ UI-disabled + API 403, ui-op applied, run log shown"))
}

/// MV-12: DELETES_DATA needs every hazard checked and the target name typed.
async fn flow_deletes_data(t: &T) -> R<String> {
    // add the column, then plan back to the head that drops it
    let add = t.new_plan(NICKNAME).await?;
    t.approve_as_ui_op(add).await?;
    let s = t.apply_as_ui_op(add).await?;
    if s != "applied" {
        return Err(format!("setup plan {add} ended {s}"));
    }
    let id = t.new_plan("").await?;
    let hz = t.plan_api(id).await?["result"]["plan"]["hazards"].clone();
    if !hz.to_string().contains("DELETES_DATA") {
        return Err(format!("plan {id} has no DELETES_DATA hazard: {hz}"));
    }

    t.login(UI_OP).await?;
    t.open_plan(id).await?;
    t.wait("document.querySelector('#confirm')", "confirm input", 10).await?;
    let n = t.js("() => document.querySelectorAll('[id^=hz-]').length").await?.as_u64().unwrap_or(0);
    for i in 0..n {
        t.click(&format!("#hz-{i}")).await?;
    }
    if t.btn_enabled("Approve").await? {
        return Err("Approve enabled before typing the target name".into());
    }
    t.type_into("#confirm", &TARGET_NAME[..TARGET_NAME.len() - 1]).await?;
    if t.btn_enabled("Approve").await? {
        return Err("Approve enabled with a partial target name".into());
    }
    t.type_into("#confirm", &TARGET_NAME[TARGET_NAME.len() - 1..]).await?;
    if !t.btn_enabled("Approve").await? {
        return Err("Approve still disabled after typing the target name".into());
    }
    t.click_btn("Approve").await?;
    t.wait_status(id, &["approved"], 15).await?;
    let s = t.apply_as_ui_op(id).await?;
    if s != "applied" {
        return Err(format!("plan {id} ended {s}: {}", t.plan_api(id).await?["apply_result"]));
    }
    Ok(format!("plan #{id} ({n} hazards incl. DELETES_DATA): approve gated on checkboxes + typed name, applied"))
}

/// Viewer sees everything but no write controls.
async fn flow_viewer(t: &T) -> R<String> {
    t.login(VIEWER).await?;
    t.goto("/projects/1").await?;
    t.wait("document.body.innerText.includes('Targets')", "project page", 15).await?;
    for b in ["Add target", "Delete", "New project"] {
        if t.has_btn(b).await? {
            return Err(format!("viewer sees {b:?} on the project page"));
        }
    }
    if t.js("() => document.querySelectorAll('[aria-label^=\"Actions for\"]').length").await? != 0 {
        return Err("viewer sees target row actions".into());
    }
    t.goto(&format!("/targets/{TARGET}")).await?;
    t.wait("document.body.innerText.includes('Plans')", "target page", 15).await?;
    if t.has_btn("New plan").await? {
        return Err("viewer sees New plan".into());
    }
    let last = t.js(&format!("async () => (await (await fetch('/api/targets/{TARGET}/plans', {{credentials: 'include'}})).json())[0].id")).await?;
    t.open_plan(last.as_u64().unwrap_or(0)).await?;
    for b in ["Approve", "Apply"] {
        if t.has_btn(b).await? {
            return Err(format!("viewer sees {b:?} on a plan"));
        }
    }
    t.goto("/users").await?;
    t.wait("document.body.innerText.includes('Admins only')", "Admins only notice on /users", 10).await?;
    Ok("no write controls on project, target, plan; /users says admins only".into())
}

// ---- schema views ----

const PROJ: &str = "/projects/1";
const ACCOUNT: &str = "table:public.account";

impl T {
    /// Clicks the element `expr` (JS expression) with a real mouse event.
    async fn click_expr(&self, expr: &str, what: &str) -> R {
        self.wait(expr, what, 15).await?;
        self.js(&format!("() => {expr}.setAttribute('data-e2e', 'x')")).await?;
        let el = self.page.find_element("[data-e2e=x]").await.map_err(e)?;
        el.click().await.map_err(e)?;
        self.js("() => document.querySelectorAll('[data-e2e]').forEach(x => x.removeAttribute('data-e2e'))").await?;
        Ok(())
    }

    async fn count(&self, css: &str) -> R<u64> {
        Ok(self.js(&format!("() => document.querySelectorAll({}).length", serde_json::to_string(css).unwrap())).await?.as_u64().unwrap_or(0))
    }

    /// Uncaught page exceptions seen since the last call; an Err if there were any.
    fn no_exceptions(&self) -> R {
        let v: Vec<String> = self.errors.lock().unwrap().drain(..).collect();
        if v.is_empty() { Ok(()) } else { Err(format!("uncaught page errors: {v:?}")) }
    }

    async fn open(&self, path: &str, ready: &str, what: &str) -> R {
        self.goto(path).await?;
        self.wait(ready, what, 20).await
    }
}

fn has_text(s: &str) -> String {
    format!("document.body.innerText.includes({})", serde_json::to_string(s).unwrap())
}

async fn flow_registry(t: &T) -> R<String> {
    t.login(ADMIN).await?;
    t.open(&format!("{PROJ}?tab=registry"), &has_text("Deployment matrix"), "registry tab").await?;
    let txt = t.text().await?;
    for s in ["Versions", "clinic-basic/2.4.0", "clinic-basic/2.3.0", "clinic-pro/1.2.0"] {
        if !txt.contains(s) {
            return Err(format!("registry lacks {s:?}"));
        }
    }
    // matrix: the table under the "Deployment matrix" heading must have at least one target link
    if t.js("() => { const h = [...document.querySelectorAll('*')].find(x => x.children.length === 0 && x.innerText && x.innerText.trim() === 'Deployment matrix'); const tb = h && h.closest('div[data-slot=card]')?.querySelector('table'); return tb ? tb.querySelectorAll('a[href^=\"/targets/\"]').length : 0 }").await?.as_u64().unwrap_or(0) == 0 {
        return Err("deployment matrix has no targets".into());
    }
    t.click_expr(
        "[...document.querySelectorAll('tbody tr')].find(r => r.cells[0] && r.cells[0].innerText.trim() === 'clinic-basic/2.4.0')",
        "version row clinic-basic/2.4.0",
    )
    .await?;
    t.wait("document.querySelector('[role=dialog]') && document.querySelector('[role=dialog]').innerText.includes('public.account.org')", "diff dialog listing public.account.org", 15)
        .await?;
    let ok = t.js("() => { const d = document.querySelector('[role=dialog]').innerText; const a = d.indexOf('Added'); return a >= 0 && d.indexOf('public.account.org') > a }").await?;
    if ok != Value::Bool(true) {
        return Err("public.account.org is not under Added".into());
    }
    t.no_exceptions()?;
    Ok("versions + matrix render; Compare 2.4.0 shows public.account.org under Added".into())
}

async fn flow_lineage(t: &T) -> R<String> {
    t.login(ADMIN).await?;
    t.open(&format!("{PROJ}?tab=lineage"), "document.querySelectorAll('.react-flow__node').length > 0", "lineage nodes").await?;
    let n0 = t.count(".react-flow__node").await?;
    // React Flow moves nodes after first paint (measure + fitView): click only once the viewport has settled
    t.wait(&format!("document.querySelector('.react-flow__node[data-id=\"{ACCOUNT}\"]')"), "account node", 15).await?;
    let vp = "() => document.querySelector('.react-flow__viewport').style.transform";
    let mut last = t.js(vp).await?;
    for _ in 0..20 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let now = t.js(vp).await?;
        if now == last {
            break;
        }
        last = now;
    }
    t.click_expr(&format!("document.querySelector('.react-flow__node[data-id=\"{ACCOUNT}\"]')"), "account node").await?;
    // the app sidebar is also an <aside>; the node panel is the one with a Close button
    t.wait("document.querySelector('aside:has(button[aria-label=Close])')?.innerText.includes('Definition')", "node side panel", 15).await?;
    let d = t.js("() => document.querySelector('aside:has(button[aria-label=Close])').innerText").await?;
    let d = d.as_str().unwrap_or("");
    for s in ["public.account", "Used by", "Definition", "CREATE TABLE"] {
        if !d.contains(s) {
            return Err(format!("panel lacks {s:?}: {}", &d[..d.len().min(200)]));
        }
    }
    // close the panel, then expand columns
    t.js("() => document.querySelector('aside button[aria-label=Close]')?.click()").await?;
    t.wait("!document.querySelector('aside:has(button[aria-label=Close])')", "panel to close", 10).await?;
    t.click("#show-columns").await?;
    t.wait(&format!("document.querySelectorAll('.react-flow__node').length > {n0}"), &format!("more than {n0} nodes with Show columns"), 20).await?;
    let n1 = t.count(".react-flow__node").await?;
    t.no_exceptions()?;
    Ok(format!("{n0} nodes; account sheet shows Used by + SQL; Show columns -> {n1} nodes"))
}

async fn flow_erd(t: &T) -> R<String> {
    t.login(ADMIN).await?;
    t.open(&format!("{PROJ}?tab=erd"), &format!("document.querySelector('.react-flow__node[data-id=\"{ACCOUNT}\"]')?.textContent.includes('public.account')"), "ERD table node public.account")
        .await?;
    if t.text().await?.contains("Diagram layout failed") {
        return Err("Diagram layout failed alert shown".into());
    }
    let node = format!("document.querySelector('.react-flow__node[data-id=\"{ACCOUNT}\"]')");
    t.wait(&format!("{node}.querySelectorAll('[title]').length > 1"), "account column rows", 10).await?;
    t.wait("document.querySelectorAll('.react-flow__edge').length > 0", "a relationship edge", 10).await?;
    let (cols, edges) = (t.count(&format!(".react-flow__node[data-id=\"{ACCOUNT}\"] .font-mono[title]")).await?, t.count(".react-flow__edge").await?);
    t.no_exceptions()?;
    Ok(format!("React Flow ERD renders public.account with {cols} column rows and {edges} relationship edges, no layout-failed alert"))
}

async fn flow_commits(t: &T) -> R<String> {
    t.login(ADMIN).await?;
    t.open(&format!("{PROJ}?tab=commits"), "document.querySelectorAll('table tbody tr').length > 0", "commit rows").await?;
    let n = t.count("table tbody tr").await?;
    t.wait("[...document.querySelectorAll('table tbody tr')].some(r => /\\bsynced\\b/.test(r.innerText))", "a row with the synced badge", 10).await?;
    if !t.has_btn("Plan to this commit").await? {
        return Err("admin lacks Plan to this commit".into());
    }
    t.no_exceptions()?;
    Ok(format!("{n} commits, one marked synced, admin sees Plan to this commit"))
}

async fn flow_node_page(t: &T) -> R<String> {
    t.login(ADMIN).await?;
    let path = format!("{PROJ}/nodes/table%3Apublic.account");
    t.open(&path, &has_text("Definition"), "node page").await?;
    let txt = t.text().await?;
    // PageHeader shows the id without its kind prefix; the kind is a chip
    for s in ["public.account", "Used by", "CREATE TABLE", "Changeset history"] {
        if !txt.contains(s) {
            return Err(format!("node page lacks {s:?}"));
        }
    }
    let before = t.js("() => location.pathname").await?;
    // a Uses/Used by row: a button inside a section card showing a mono node name
    t.click_expr("[...document.querySelectorAll('section button')].find(b => b.querySelector('span.font-mono'))", "a Uses/Used by row").await?;
    t.wait(&format!("location.pathname !== {}", before), "navigation to another node", 10).await?;
    t.wait(&has_text("Changeset history"), "second node page", 15).await?;
    let after = t.js("() => location.pathname").await?;
    t.no_exceptions()?;
    Ok(format!("account page complete; chip navigated to {after}"))
}

async fn flow_deployments(t: &T) -> R<String> {
    t.login(ADMIN).await?;
    t.open("/deployments", "document.querySelectorAll('table tbody tr').length > 0", "deployment rows").await?;
    let rows = t.count("table tbody tr").await?;
    let linked = t.count("table tbody tr a[href^=\"/plans/\"]").await?;
    if linked < rows {
        return Err(format!("{rows} rows but only {linked} plan links"));
    }
    t.open("/deployments?status=applied", "document.querySelectorAll('table tbody tr').length > 0", "applied rows").await?;
    // find the Status column by its header, so column reordering doesn't break the check
    let bad = t.js("() => { const i = [...document.querySelectorAll('table thead th')].findIndex(h => h.innerText.trim().toLowerCase() === 'status'); return [...document.querySelectorAll('table tbody tr')].map(r => r.cells[i].innerText.trim().split('\\n')[0]).filter(s => s.toLowerCase() !== 'applied') }").await?;
    if bad.as_array().map_or(true, |a| !a.is_empty()) {
        return Err(format!("status=applied shows other statuses: {bad}"));
    }
    let n = t.count("table tbody tr").await?;
    t.no_exceptions()?;
    Ok(format!("{rows} rows all link to /plans/<id>; ?status=applied shows {n} applied only"))
}

async fn flow_viewer_schema(t: &T) -> R<String> {
    t.login(VIEWER).await?;
    t.open(&format!("{PROJ}?tab=commits"), "document.querySelectorAll('table tbody tr').length > 0", "commit rows").await?;
    if t.has_btn("Plan to this commit").await? {
        return Err("viewer sees Plan to this commit".into());
    }
    t.open(&format!("{PROJ}?tab=lineage"), "document.querySelectorAll('.react-flow__node').length > 0", "lineage nodes as viewer").await?;
    let n = t.count(".react-flow__node").await?;
    t.no_exceptions()?;
    Ok(format!("no Plan button on commits; lineage shows {n} nodes"))
}

#[tokio::main]
async fn main() {
    let base = std::env::args().nth(1).unwrap_or_else(|| "http://127.0.0.1:8080".into());
    let config = BrowserConfig::builder()
        .chrome_executable("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        .window_size(1280, 900)
        // own profile so two runs (or a shot) can run at once
        .user_data_dir(std::env::temp_dir().join(format!("rizome-e2e-{}", std::process::id())))
        .request_timeout(Duration::from_secs(120))
        .build()
        .expect("browser config");
    let (mut browser, mut handler) = Browser::launch(config).await.expect("launch chrome");
    let h = tokio::spawn(async move { while handler.next().await.is_some() {} });
    let page = browser.new_page("about:blank").await.expect("page");
    let errors = Arc::new(Mutex::new(Vec::new()));
    let mut ex = page.event_listener::<EventExceptionThrown>().await.expect("exception listener");
    let sink = errors.clone();
    tokio::spawn(async move {
        while let Some(ev) = ex.next().await {
            let d = &ev.exception_details;
            let desc = d.exception.as_ref().and_then(|o| o.description.clone()).unwrap_or_default();
            sink.lock().unwrap().push(format!("{} {desc} @{}", d.text, d.url.clone().unwrap_or_default()));
        }
    });
    let t = T { page, base, errors };

    let mut failed = 0;
    // FLOW=<substring> runs only the flows whose name contains it
    let only = std::env::var("FLOW").unwrap_or_default();
    macro_rules! run {
        ($name:expr, $f:expr) => {{
            if $name.contains(only.as_str()) {
                let r = $f.await;
                match &r {
                    Ok(msg) => println!("PASS  {}: {}", $name, msg),
                    Err(err) => {
                        failed += 1;
                        println!("FAIL  {}: {}", $name, err)
                    }
                }
            }
        }};
    }
    run!("approve/apply + appliers 403 + run log", flow_approve_apply(&t));
    run!("DELETES_DATA confirm", flow_deletes_data(&t));
    run!("viewer read-only", flow_viewer(&t));
    run!("registry + version diff", flow_registry(&t));
    run!("lineage graph + node sheet", flow_lineage(&t));
    run!("ERD", flow_erd(&t));
    run!("commits tab", flow_commits(&t));
    run!("node page", flow_node_page(&t));
    run!("deployments", flow_deployments(&t));
    run!("viewer schema views", flow_viewer_schema(&t));

    let _ = browser.close().await;
    let _ = h.await;
    std::process::exit(if failed > 0 { 1 } else { 0 });
}
