// Google sign-in for an installed app (RFC 8252): open the system browser with a PKCE
// challenge, listen once on a random loopback port, and hand the code back to the page.
// The page sends the code and verifier to the Worker, which holds the client secret.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Grant {
    code: String,
    code_verifier: String,
    redirect_uri: String,
}

fn random_b64(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

const PAGE_OK: &str = "<!doctype html><meta charset=utf-8><title>Finance Desk</title><body style=\"font-family:sans-serif;padding:40px\"><h1>You can close this tab</h1><p>Go back to Finance Desk to finish signing in.</p>";
const PAGE_FAIL: &str = "<!doctype html><meta charset=utf-8><title>Finance Desk</title><body style=\"font-family:sans-serif;padding:40px\"><h1>Sign-in did not finish</h1><p>Go back to Finance Desk and try again.</p>";

#[tauri::command]
pub async fn google_sign_in(app: tauri::AppHandle, client_id: String) -> Result<Grant, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Could not start sign-in: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");
    let verifier = random_b64(48);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_b64(16);

    let mut auth = url::Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
    auth.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", "openid email")
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &state)
        .append_pair("prompt", "select_account");
    app.opener()
        .open_url(auth.as_str(), None::<&str>)
        .map_err(|e| format!("Could not open the browser: {e}"))?;

    let expected_state = state.clone();
    let result = tauri::async_runtime::spawn_blocking(move || wait_for_code(listener, &expected_state))
        .await
        .map_err(|e| e.to_string())??;
    Ok(Grant { code: result, code_verifier: verifier, redirect_uri })
}

fn wait_for_code(listener: TcpListener, expected_state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        if Instant::now() > deadline {
            return Err("Sign-in timed out. Try again.".into());
        }
        let (mut stream, _) = match listener.accept() {
            Ok(pair) => pair,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(150));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        stream.set_nonblocking(false).ok();
        stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
        let mut line = String::new();
        BufReader::new(&stream).read_line(&mut line).ok();
        // "GET /callback?code=...&state=... HTTP/1.1"
        let path = line.split_whitespace().nth(1).unwrap_or("");
        if !path.starts_with("/callback") {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            continue;
        }
        let parsed = url::Url::parse(&format!("http://127.0.0.1{path}")).map_err(|e| e.to_string())?;
        let mut code = None;
        let mut state = None;
        let mut error = None;
        for (k, v) in parsed.query_pairs() {
            match k.as_ref() {
                "code" => code = Some(v.into_owned()),
                "state" => state = Some(v.into_owned()),
                "error" => error = Some(v.into_owned()),
                _ => {}
            }
        }
        let ok = error.is_none() && code.is_some() && state.as_deref() == Some(expected_state);
        let page = if ok { PAGE_OK } else { PAGE_FAIL };
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            page.len(),
            page
        );
        if let Some(err) = error {
            return Err(if err == "access_denied" { "Sign-in was cancelled.".into() } else { format!("Google said: {err}") });
        }
        if state.as_deref() != Some(expected_state) {
            return Err("The sign-in reply did not match. Try again.".into());
        }
        return code.ok_or_else(|| "Google did not return a sign-in code".to_string());
    }
}
