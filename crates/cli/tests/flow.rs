//! Log in against a fake API, then use the stored session for a list and a streamed chat reply.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    process::{Command, Stdio},
    thread,
};

/// Answer each request by its first line; record the cookie the CLI sends.
fn serve(listener: TcpListener) {
    for stream in listener.incoming() {
        let mut stream = stream.unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut first = String::new();
        reader.read_line(&mut first).unwrap();
        let (mut len, mut cookie) = (0, String::new());
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let lower = line.to_ascii_lowercase();
            if let Some(v) = lower.strip_prefix("content-length:") {
                len = v.trim().parse().unwrap();
            }
            if lower.starts_with("cookie:") {
                cookie = line.trim().to_string();
            }
            if line == "\r\n" {
                break;
            }
        }
        let mut body = vec![0; len];
        reader.read_exact(&mut body).unwrap();
        let body = String::from_utf8(body).unwrap();
        let authed = cookie == "cookie: openjam_session=tok123";
        let (status, kind, extra, out) = match first.split_whitespace().nth(1).unwrap() {
            "/auth/login" if body.contains("\"password\":\"hunter22\"") => (
                "200 OK",
                "application/json",
                "set-cookie: openjam_session=tok123; Path=/\r\n",
                r#"{"role":"owner"}"#.to_string(),
            ),
            "/v1/projects" if authed => (
                "200 OK",
                "application/json",
                "",
                r#"{"projects":[{"id":"p1","name":"Acme"}]}"#.to_string(),
            ),
            "/v1/chat/threads/t1/messages" if authed && body.contains("\"content\":\"hi\"") => (
                "200 OK",
                "text/event-stream",
                "",
                "event: message\ndata: {\"content\":\"hello\"}\n\nevent: done\ndata: {}\n\n"
                    .to_string(),
            ),
            _ => (
                "401 Unauthorized",
                "application/json",
                "",
                r#"{"error":"no"}"#.to_string(),
            ),
        };
        write!(
            stream,
            "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\n{extra}content-length: {}\r\nconnection: close\r\n\r\n{out}",
            out.len()
        )
        .unwrap();
    }
}

fn openjam(url: &str, config: &str, args: &[&str], stdin: &str) -> (bool, String, String) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_openjam"))
        .args(args)
        .env("OPENJAM_API_URL", url)
        .env("OPENJAM_CONFIG", config)
        .env_remove("OPENJAM_API_KEY")
        .env_remove("OPENJAM_PASSWORD")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(stdin.as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    (
        out.status.success(),
        String::from_utf8(out.stdout).unwrap(),
        String::from_utf8(out.stderr).unwrap(),
    )
}

#[test]
fn login_then_use_the_session() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    thread::spawn(move || serve(listener));
    let dir = tempfile::tempdir().unwrap();
    let config = dir.path().join("config.json");
    let config = config.to_str().unwrap();

    let (ok, _, err) = openjam(&url, config, &["projects", "list"], "");
    assert!(!ok && err.contains("401"), "{err}");

    let (ok, _, err) = openjam(&url, config, &["auth", "login", "a@b.co"], "hunter22\n");
    assert!(ok, "{err}");
    assert!(
        !std::fs::read_to_string(config)
            .unwrap()
            .contains("hunter22")
    );

    let (ok, out, err) = openjam(&url, config, &["projects", "list"], "");
    assert!(ok, "{err}");
    assert_eq!(out, "id  name\np1  Acme\n");

    let (ok, out, err) = openjam(&url, config, &["chat", "send", "t1", "hi"], "");
    assert!(ok, "{err}");
    assert!(
        out.contains("data: {\"content\":\"hello\"}") && out.contains("event: done"),
        "{out}"
    );
}
