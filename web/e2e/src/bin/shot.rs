//! Screenshots app pages at 1440x900 as admin, for comparing against the design frames.
//! Run: shot <out_dir> <path> [path...]   (BASE env, default http://127.0.0.1:8080; DARK=1 for dark mode)
//! Each path is saved as <out_dir>/<path with / replaced by _>.png.

use std::time::Duration;

use chromiumoxide::browser::{Browser, BrowserConfig};
use chromiumoxide::page::ScreenshotParams;
use futures::StreamExt;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (out, paths) = args.split_first().expect("usage: shot <out_dir> <path>...");
    let base = std::env::var("BASE").unwrap_or_else(|_| "http://127.0.0.1:8080".into());
    std::fs::create_dir_all(out).unwrap();
    let config = BrowserConfig::builder()
        .chrome_executable("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        .window_size(1440, 900)
        .viewport(None)
        // own profile so several shots (and the e2e run) can run at once
        .user_data_dir(std::env::temp_dir().join(format!("rizome-shot-{}", std::process::id())))
        .request_timeout(Duration::from_secs(60))
        .build()
        .unwrap();
    let (mut browser, mut handler) = Browser::launch(config).await.expect("launch chrome");
    tokio::spawn(async move { while handler.next().await.is_some() {} });
    let page = browser.new_page(format!("{base}/api/me")).await.unwrap();
    // NOLOGIN=1 shoots logged out (e.g. /login)
    if std::env::var("NOLOGIN").is_err() {
        page.evaluate(
            "fetch('/api/auth/login', {method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email:'admin@rizome.local', password:'admin12345'})}).then(r => r.status)",
        )
        .await
        .unwrap();
    }
    let dark = std::env::var("DARK").is_ok();
    for p in paths {
        page.goto(format!("{base}{p}")).await.unwrap();
        if dark {
            page.evaluate("document.documentElement.classList.add('dark')").await.unwrap();
        }
        // let queries and layout settle; WAIT=<ms> for slow pages (lineage)
        let wait = std::env::var("WAIT").ok().and_then(|w| w.parse().ok()).unwrap_or(2500);
        tokio::time::sleep(Duration::from_millis(wait)).await;
        // CLICK=<css selector> or CLICK=text:<button text>: open a menu/dialog/popover before the shot
        // several clicks in order: CLICK='a||text:B'
        for c in std::env::var("CLICK").unwrap_or_default().split("||").filter(|c| !c.is_empty()) {
            let c = c.to_string();
            page.evaluate("document.querySelectorAll('[data-shot]').forEach(x => x.removeAttribute('data-shot'))").await.ok();
            let sel = match c.strip_prefix("text:") {
                Some(t) => {
                    let js = format!(
                        "(() => {{ const b = [...document.querySelectorAll('button,[role=menuitem],a')].find(b => b.innerText.trim() === {} && b.offsetParent !== null); if (b) b.setAttribute('data-shot','x'); return !!b }})()",
                        serde_json::to_string(t).unwrap()
                    );
                    page.evaluate(js).await.unwrap();
                    "[data-shot=x]".to_string()
                }
                None => c,
            };
            match page.find_element(&sel).await {
                Ok(el) => {
                    el.click().await.ok();
                }
                Err(err) => eprintln!("CLICK {sel}: {err}"),
            }
            tokio::time::sleep(Duration::from_millis(800)).await;
        }
        let name = format!("{out}/{}.png", p.trim_start_matches('/').replace(['/', '?', '&', '='], "_"));
        page.save_screenshot(ScreenshotParams::builder().build(), &name).await.unwrap();
        println!("{name}");
    }
    browser.close().await.ok();
}
