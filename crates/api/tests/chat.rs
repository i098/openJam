//! The chat tool loop with a fake model: a read tool runs at once, a write tool waits for the
//! approval, and the thread keeps every message. Needs `DATABASE_URL`.

use async_trait::async_trait;
use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use openjam_api::{chat::ChatModel, router, state::AppState};
use openjam_core::config::Config;
use openjam_engines::{EngineError, Provider};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};
use tower::ServiceExt;
use uuid::Uuid;

/// Replies from a script, in order, and keeps each transcript it was given.
#[derive(Default)]
struct FakeModel {
    replies: Mutex<VecDeque<&'static str>>,
    seen: Mutex<Vec<String>>,
}

#[async_trait]
impl ChatModel for FakeModel {
    async fn providers(&self, _: &PgPool, _: Uuid) -> openjam_api::Result<Vec<Provider>> {
        Ok(vec![Provider::Claude])
    }
    async fn reply(
        &self,
        _: Uuid,
        providers: &[Provider],
        _system: &str,
        transcript: &str,
    ) -> Result<String, EngineError> {
        assert_eq!(providers, [Provider::Claude]);
        self.seen.lock().unwrap().push(transcript.to_string());
        self.replies
            .lock()
            .unwrap()
            .pop_front()
            .map(str::to_string)
            .ok_or(EngineError::Unavailable("script ended".into()))
    }
}

fn app(pool: PgPool, chat: Option<Arc<dyn ChatModel>>) -> Router {
    router(AppState {
        pool,
        config: Arc::new(Config {
            database_url: "unused in tests".into(),
            bind: "127.0.0.1:0".into(),
            allow_signup: true,
            cookie_secure: false,
            session_days: 30,
            scan_cap_per_day: None,
        }),
        github: None,
        chat,
        engines: None,
    })
}

async fn send(
    app: &Router,
    method: &str,
    uri: &str,
    cookie: &str,
    body: Option<Value>,
) -> (StatusCode, String) {
    let mut b = Request::builder().method(method).uri(uri);
    if !cookie.is_empty() {
        b = b.header(header::COOKIE, cookie);
    }
    let req = match body {
        Some(v) => b
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(v.to_string())),
        None => b.body(Body::empty()),
    }
    .unwrap();
    let response = app.clone().oneshot(req).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8_lossy(&bytes).into_owned())
}

async fn session(app: &Router) -> String {
    let req = Request::builder()
        .method("POST")
        .uri("/auth/signup")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({"email":"c@d.co","password":"hunter22"}).to_string(),
        ))
        .unwrap();
    let r = app.clone().oneshot(req).await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let cookie = r.headers()[header::SET_COOKIE].to_str().unwrap();
    cookie.split(';').next().unwrap().to_string()
}

/// The `data` of each `message` event in an SSE body.
fn streamed(body: &str) -> Vec<Value> {
    body.split("\n\n")
        .filter(|e| e.contains("event: message"))
        .filter_map(|e| e.lines().find_map(|l| l.strip_prefix("data: ")))
        .map(|d| serde_json::from_str(d).unwrap())
        .collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn tool_loop_runs_reads_and_waits_for_write_approval(pool: PgPool) {
    let model = Arc::new(FakeModel::default());
    model.replies.lock().unwrap().extend([
        r#"{"tool": "get_me", "arguments": {}}"#,
        "Sure. ```json\n{\"tool\": \"create_project\", \"arguments\": {\"body\": {\"name\": \"Acme\", \"domain\": \"acme.com\"}}}\n```",
        "I made the project **Acme**.",
    ]);
    let app = app(pool.clone(), Some(model.clone()));
    let cookie = session(&app).await;

    let (status, body) = send(&app, "POST", "/v1/chat/threads", &cookie, Some(json!({}))).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let thread: Value = serde_json::from_str(&body).unwrap();
    let id = thread["id"].as_str().unwrap();

    let (status, body) = send(
        &app,
        "POST",
        &format!("/v1/chat/threads/{id}/messages"),
        &cookie,
        Some(json!({"content": "Track acme.com", "model": "claude"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let events = streamed(&body);
    let kinds: Vec<_> = events
        .iter()
        .map(|m| (m["role"].as_str().unwrap(), m["toolStatus"].as_str()))
        .collect();
    assert_eq!(
        kinds,
        [
            ("user", None),
            ("tool", Some("done")),
            ("tool", Some("pending"))
        ]
    );
    assert!(events[1]["content"].as_str().unwrap().contains("c@d.co"));
    let projects: i64 = sqlx::query_scalar("SELECT count(*) FROM projects")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(projects, 0, "a write tool must wait for the approval");

    // A new message cannot skip the waiting call.
    let (status, _) = send(
        &app,
        "POST",
        &format!("/v1/chat/threads/{id}/messages"),
        &cookie,
        Some(json!({"content": "hello"})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    let call = events[2]["id"].as_str().unwrap();
    let uri = format!("/v1/chat/threads/{id}/tool-calls/{call}");
    let (status, body) = send(&app, "POST", &uri, &cookie, Some(json!({"approve": true}))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let events = streamed(&body);
    assert_eq!(events[0]["toolStatus"], "done");
    assert!(events[0]["content"].as_str().unwrap().contains("acme.com"));
    assert_eq!(events[1]["content"], "I made the project **Acme**.");
    // The last model call saw the tool result.
    assert!(model.seen.lock().unwrap()[2].contains("Tool call create_project"));

    let (status, _) = send(&app, "POST", &uri, &cookie, Some(json!({"approve": true}))).await;
    assert_eq!(status, StatusCode::CONFLICT, "a call runs once");

    // The thread keeps every message, in order, and takes the first message as its title.
    let (_, body) = send(
        &app,
        "GET",
        &format!("/v1/chat/threads/{id}"),
        &cookie,
        None,
    )
    .await;
    let saved: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(saved["title"], "Track acme.com");
    assert_eq!(saved["model"], "claude");
    let roles: Vec<_> = saved["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["role"].as_str().unwrap())
        .collect();
    assert_eq!(roles, ["user", "tool", "tool", "assistant"]);
    let (_, body) = send(&app, "GET", "/v1/chat/threads", &cookie, None).await;
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["threads"][0]["id"],
        id
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn denied_call_never_runs(pool: PgPool) {
    let model = Arc::new(FakeModel::default());
    model.replies.lock().unwrap().extend([
        r#"{"tool": "create_project", "arguments": {"body": {"name": "X", "domain": "x.com"}}}"#,
        "Fine, I did not make it.",
    ]);
    let app = app(pool.clone(), Some(model));
    let cookie = session(&app).await;
    let (_, body) = send(&app, "POST", "/v1/chat/threads", &cookie, Some(json!({}))).await;
    let id = serde_json::from_str::<Value>(&body).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (_, body) = send(
        &app,
        "POST",
        &format!("/v1/chat/threads/{id}/messages"),
        &cookie,
        Some(json!({"content": "make x.com"})),
    )
    .await;
    let call = streamed(&body)[1]["id"].as_str().unwrap().to_string();
    let (_, body) = send(
        &app,
        "POST",
        &format!("/v1/chat/threads/{id}/tool-calls/{call}"),
        &cookie,
        Some(json!({"approve": false})),
    )
    .await;
    let events = streamed(&body);
    assert_eq!(events[0]["toolStatus"], "denied");
    assert_eq!(events[1]["role"], "assistant");
    let projects: i64 = sqlx::query_scalar("SELECT count(*) FROM projects")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(projects, 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn without_an_engine_the_chat_says_what_to_add(pool: PgPool) {
    let app = app(pool, None);
    let cookie = session(&app).await;
    let (_, body) = send(&app, "POST", "/v1/chat/threads", &cookie, Some(json!({}))).await;
    let id = serde_json::from_str::<Value>(&body).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (status, body) = send(
        &app,
        "POST",
        &format!("/v1/chat/threads/{id}/messages"),
        &cookie,
        Some(json!({"content": "hi"})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body.contains("add an OpenAI or Claude API key"), "{body}");
}
