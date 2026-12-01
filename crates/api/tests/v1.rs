//! End-to-end HTTP flow: sign up, make a key, use the key. Needs `DATABASE_URL`.

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use openjam_api::{router, state::AppState};
use openjam_core::config::Config;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::sync::Arc;
use tower::ServiceExt;

fn app(pool: PgPool) -> Router {
    let config = Config {
        database_url: "unused in tests".into(),
        bind: "127.0.0.1:0".into(),
        allow_signup: true,
        cookie_secure: false,
        session_days: 30,
        scan_cap_per_day: None,
    };
    router(AppState {
        pool,
        config: Arc::new(config),
        github: None,
        chat: None,
        engines: None,
    })
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Option<String>, Value) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let cookie = response
        .headers()
        .get(header::SET_COOKIE)
        .map(|v| v.to_str().unwrap().split(';').next().unwrap().to_string());
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body = if bytes.is_empty() {
        json!(null)
    } else {
        serde_json::from_slice(&bytes).unwrap()
    };
    (status, cookie, body)
}

fn json_request(method: &str, uri: &str, body: Value) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

#[sqlx::test(migrations = "../../migrations")]
async fn signup_key_and_projects(pool: PgPool) {
    let app = app(pool);

    let (status, cookie, body) = send(
        &app,
        json_request(
            "POST",
            "/auth/signup",
            json!({"email":"a@b.co","password":"hunter22","name":"A"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "signup: {body}");
    assert_eq!(body["user"]["name"], "A", "signup echoes the name: {body}");
    let cookie = cookie.expect("session cookie");
    assert!(cookie.starts_with("openjam_session="));

    let (status, _, body) = send(
        &app,
        json_request("POST", "/v1/api-keys", json!({"name":"laptop"})),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "no session: {body}");

    let mut key_request = json_request("POST", "/v1/api-keys", json!({"name":"laptop"}));
    key_request
        .headers_mut()
        .insert(header::COOKIE, cookie.parse().unwrap());
    let (status, _, body) = send(&app, key_request).await;
    assert_eq!(status, StatusCode::CREATED, "create key: {body}");
    let key = body["key"].as_str().unwrap().to_string();
    assert!(key.starts_with("sk_"));

    let mut create = json_request(
        "POST",
        "/v1/projects",
        json!({"name":"Acme","domain":"https://acme.com/"}),
    );
    create.headers_mut().insert(
        header::AUTHORIZATION,
        format!("Bearer {key}").parse().unwrap(),
    );
    let (status, _, body) = send(&app, create).await;
    assert_eq!(status, StatusCode::CREATED, "create project: {body}");
    assert_eq!(body["domain"], "acme.com");
    assert_eq!(body["siteUrl"], "https://acme.com");

    let list = Request::builder()
        .uri("/v1/projects")
        .header(header::AUTHORIZATION, format!("Bearer {key}"))
        .body(Body::empty())
        .unwrap();
    let (status, _, body) = send(&app, list).await;
    assert_eq!(status, StatusCode::OK, "list: {body}");
    assert_eq!(body["projects"].as_array().unwrap().len(), 1);
    assert_eq!(body["projects"][0]["name"], "Acme");
    let id = body["projects"][0]["id"].as_str().unwrap().to_string();
    let bearer = |mut request: Request<Body>| {
        request.headers_mut().insert(
            header::AUTHORIZATION,
            format!("Bearer {key}").parse().unwrap(),
        );
        request
    };
    let uri = format!("/v1/projects/{id}");
    let (status, _, body) = send(
        &app,
        bearer(json_request("PATCH", &uri, json!({"name":"  Acme Two "}))),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "rename: {body}");
    assert_eq!(body["name"], "Acme Two");
    let (status, _, _) = send(
        &app,
        bearer(json_request("PATCH", &uri, json!({"name":" "}))),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "empty name");
    let delete = || {
        bearer(
            Request::builder()
                .method("DELETE")
                .uri(&uri)
                .body(Body::empty())
                .unwrap(),
        )
    };
    let (status, _, _) = send(&app, delete()).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _, _) = send(&app, delete()).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "already archived");
    let list = Request::builder()
        .uri("/v1/projects")
        .body(Body::empty())
        .unwrap();
    let (_, _, body) = send(&app, bearer(list)).await;
    assert_eq!(
        body["projects"],
        json!([]),
        "archived project leaves the list"
    );
    let usage = Request::builder()
        .uri("/v1/usage")
        .body(Body::empty())
        .unwrap();
    let (status, _, body) = send(&app, bearer(usage)).await;
    assert_eq!(status, StatusCode::OK, "usage: {body}");
    assert_eq!(body["entries"], json!([]));
}

#[sqlx::test(migrations = "../../migrations")]
async fn rename_self(pool: PgPool) {
    let app = app(pool);
    let (_, cookie, _) = send(
        &app,
        json_request(
            "POST",
            "/auth/signup",
            json!({"email":"a@b.co","password":"hunter22","name":"A"}),
        ),
    )
    .await;
    let cookie = cookie.unwrap();
    let patch = |name: &str| {
        let mut request = json_request("PATCH", "/v1/me", json!({ "name": name }));
        request
            .headers_mut()
            .insert(header::COOKIE, cookie.parse().unwrap());
        request
    };

    let (status, _, body) = send(&app, patch("  Ada  ")).await;
    assert_eq!(status, StatusCode::OK, "rename: {body}");
    assert_eq!(body["user"]["name"], "Ada");
    let me = Request::builder()
        .uri("/auth/me")
        .header(header::COOKIE, &cookie)
        .body(Body::empty())
        .unwrap();
    let (_, _, body) = send(&app, me).await;
    assert_eq!(body["user"]["name"], "Ada", "the new name persists");

    let (status, _, body) = send(&app, patch(&"x".repeat(81))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "too long: {body}");
    let (status, _, body) = send(&app, patch(" ")).await;
    assert_eq!(status, StatusCode::OK, "clear: {body}");
    assert_eq!(body["user"]["name"], json!(null));

    let mut create = json_request("POST", "/v1/api-keys", json!({"name":"k"}));
    create
        .headers_mut()
        .insert(header::COOKIE, cookie.parse().unwrap());
    let (_, _, body) = send(&app, create).await;
    let mut by_key = json_request("PATCH", "/v1/me", json!({"name":"Bot"}));
    by_key.headers_mut().insert(
        header::AUTHORIZATION,
        format!("Bearer {}", body["key"].as_str().unwrap())
            .parse()
            .unwrap(),
    );
    let (status, _, body) = send(&app, by_key).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "key cannot rename: {body}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn rejects_bad_requests(pool: PgPool) {
    let app = app(pool);

    let (status, _, body) = send(
        &app,
        Request::builder()
            .uri("/v1/projects")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["code"], "unauthorized");

    let (status, _, body) = send(
        &app,
        json_request(
            "POST",
            "/auth/signup",
            json!({"email":"x@y.co","password":"short"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "invalid_request");

    let (status, _, _body) = send(
        &app,
        Request::builder()
            .uri("/v1/brand")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "routes check credentials");

    let (status, cookie, _) = send(
        &app,
        json_request(
            "POST",
            "/auth/signup",
            json!({"email":"q@r.co","password":"hunter22"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let mut billing = Request::builder()
        .uri("/v1/billing")
        .body(Body::empty())
        .unwrap();
    billing
        .headers_mut()
        .insert(header::COOKIE, cookie.unwrap().parse().unwrap());
    let (status, _, body) = send(&app, billing).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["plan"], "self_hosted");
    assert_eq!(body["paymentRequired"], false);

    let (status, _, _body) = send(
        &app,
        Request::builder()
            .uri("/healthz")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[sqlx::test(migrations = "../../migrations")]
async fn readyz_and_metrics(pool: PgPool) {
    let app = app(pool);
    let get = |uri: &str| Request::builder().uri(uri).body(Body::empty()).unwrap();

    let (status, _, body) = send(&app, get("/readyz")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["database"], "up");

    let response = app.clone().oneshot(get("/metrics")).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let text = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(text.contains("openjam_db_up 1"));
    assert!(text.contains("openjam_jobs{status=\"queued\"} 0"));
    assert!(text.contains("openjam_http_requests_total{class=\"2xx\"}"));
}

/// The dashboard's first-run path: brand, competitors, prompts, then a scan.
#[sqlx::test(migrations = "../../migrations")]
async fn brand_prompts_and_scan(pool: PgPool) {
    let app = app(pool.clone());
    let (status, cookie, body) = send(
        &app,
        json_request(
            "POST",
            "/auth/signup",
            json!({"email":"a@b.co","password":"hunter22","name":"A"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "signup: {body}");
    let cookie = cookie.expect("session cookie");

    let mut key_request = json_request("POST", "/v1/api-keys", json!({"name":"laptop"}));
    key_request
        .headers_mut()
        .insert(header::COOKIE, cookie.parse().unwrap());
    let (status, _, body) = send(&app, key_request).await;
    assert_eq!(status, StatusCode::CREATED, "create key: {body}");
    let key = body["key"].as_str().unwrap().to_string();

    let mut create = json_request(
        "POST",
        "/v1/projects",
        json!({"name":"Acme","domain":"acme.com"}),
    );
    create.headers_mut().insert(
        header::AUTHORIZATION,
        format!("Bearer {key}").parse().unwrap(),
    );
    let (status, _, body) = send(&app, create).await;
    assert_eq!(status, StatusCode::CREATED, "create project: {body}");

    let call = |method: &str, uri: &str, body: Value| {
        let mut request = json_request(method, uri, body);
        request.headers_mut().insert(
            header::AUTHORIZATION,
            format!("Bearer {key}").parse().unwrap(),
        );
        request
    };

    let (status, _, body) = send(
        &app,
        call("PATCH", "/v1/brand", json!({"positioning":"Fast bikes"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "brand: {body}");
    assert_eq!(body["version"], 1, "first version: {body}");
    assert_eq!(body["positioning"], "Fast bikes");

    // Context fields save on top of version 1 and keep the fields left out.
    let (status, _, body) = send(
        &app,
        call(
            "PATCH",
            "/v1/brand",
            json!({"baseVersion":1,"tone":"Plain","preferences":"No emoji","briefing":"Long text"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "context: {body}");
    assert_eq!(body["version"], 2);
    assert_eq!(body["positioning"], "Fast bikes");
    assert_eq!(body["briefing"], "Long text");

    // A save from a stale version fails and changes nothing.
    let (status, _, body) = send(
        &app,
        call("PATCH", "/v1/brand", json!({"baseVersion":1,"tone":"Loud"})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "stale save: {body}");
    let (_, _, body) = send(&app, call("GET", "/v1/brand", Value::Null)).await;
    assert_eq!(body["version"], 2);
    assert_eq!(body["tone"], "Plain");

    // An empty string clears a field; a field over its limit is refused.
    let (_, _, body) = send(
        &app,
        call(
            "PATCH",
            "/v1/brand",
            json!({"baseVersion":2,"preferences":""}),
        ),
    )
    .await;
    assert_eq!(body["preferences"], Value::Null, "cleared: {body}");
    let (status, _, _) = send(
        &app,
        call(
            "PATCH",
            "/v1/brand",
            json!({"preferences":"x".repeat(3001)}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, body) = send(
        &app,
        call(
            "POST",
            "/v1/brand/competitors",
            json!({"competitors":["Canyon"]}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "competitors: {body}");
    assert_eq!(body["competitors"][0]["name"], "Canyon");

    let (status, _, body) = send(
        &app,
        call(
            "POST",
            "/v1/prompts/bulk",
            json!({"prompts":[
                {"text":"best commuter ebike","topic":"buying"},
                {"text":"best commuter ebike"}
            ]}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "bulk prompts: {body}");
    assert_eq!(body["added"], 1, "one duplicate skipped: {body}");
    assert_eq!(body["existing"], 1);

    let (status, _, body) = send(&app, call("GET", "/v1/prompts", json!(null))).await;
    assert_eq!(status, StatusCode::OK, "list prompts: {body}");
    assert_eq!(body["prompts"].as_array().unwrap().len(), 1);
    assert_eq!(body["counts"]["tracked"], 1);
    let prompt_id = body["prompts"][0]["id"].as_str().unwrap().to_string();

    // A paused-only project cannot start a scan.
    let pause = call(
        "POST",
        &format!("/v1/prompts/{prompt_id}/pause"),
        json!({"paused":true}),
    );
    let (status, _, body) = send(&app, pause).await;
    assert_eq!(status, StatusCode::OK, "pause: {body}");
    assert_eq!(body["status"], "paused");
    let (status, _, body) = send(&app, call("POST", "/v1/visibility-runs", json!({}))).await;
    assert_eq!(status, StatusCode::CONFLICT, "no active prompts: {body}");

    let resume = call(
        "POST",
        &format!("/v1/prompts/{prompt_id}/pause"),
        json!({"paused":false}),
    );
    let (status, _, body) = send(&app, resume).await;
    assert_eq!(status, StatusCode::OK, "resume: {body}");
    assert_eq!(body["status"], "active");

    let (status, _, body) = send(&app, call("POST", "/v1/visibility-runs", json!({}))).await;
    assert_eq!(status, StatusCode::ACCEPTED, "start scan: {body}");
    assert_eq!(body["promptCount"], 1);
    assert_eq!(body["platformCount"], 3);
    let run_id = body["runId"].as_str().unwrap().to_string();
    let (status, _, body) = send(
        &app,
        call("GET", &format!("/v1/visibility-runs/{run_id}"), json!(null)),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "get run: {body}");
    assert_eq!(body["status"], "running");

    // The first scan makes the project live for the scheduler.
    let (_, _, body) = send(&app, call("GET", "/v1/projects", json!(null))).await;
    assert_eq!(
        body["projects"][0]["status"], "active",
        "project went live: {body}"
    );

    // A running first scan blocks research; a failed one shows its reason and does not.
    let (status, _, body) = send(&app, call("POST", "/v1/research-requests", json!({}))).await;
    assert_eq!(status, StatusCode::CONFLICT, "scan running: {body}");
    let run_uuid: uuid::Uuid = run_id.parse().unwrap();
    sqlx::query("UPDATE scan_calls SET status = 'failed', error = 'model not supported', finished_at = now() WHERE run_id = $1")
        .bind(run_uuid)
        .execute(&pool)
        .await
        .unwrap();
    openjam_core::tracking::refresh_run(&pool, run_uuid)
        .await
        .unwrap();
    let (_, _, body) = send(
        &app,
        call("GET", &format!("/v1/visibility-runs/{run_id}"), json!(null)),
    )
    .await;
    assert_eq!(body["status"], "failed", "{body}");
    assert_eq!(body["error"], "model not supported", "{body}");
    let (status, _, body) = send(&app, call("POST", "/v1/research-requests", json!({}))).await;
    assert_eq!(status, StatusCode::ACCEPTED, "failed scan: {body}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn site_draft_needs_a_model_account(pool: PgPool) {
    let app = app(pool.clone());
    let (_, cookie, _) = send(
        &app,
        json_request(
            "POST",
            "/auth/signup",
            json!({"email":"a@b.co","password":"hunter22"}),
        ),
    )
    .await;
    let cookie = cookie.unwrap();
    let call = |method: &str, uri: &str, body: Value| {
        let mut request = json_request(method, uri, body);
        request
            .headers_mut()
            .insert(header::COOKIE, cookie.parse().unwrap());
        request
    };
    send(
        &app,
        call(
            "POST",
            "/v1/projects",
            json!({"name":"Acme","domain":"acme.com"}),
        ),
    )
    .await;
    let start = json!({"locale":"en-US","audience":"teams"});
    let (status, _, body) = send(&app, call("POST", "/v1/site-drafts", start.clone())).await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "no account: {body}"
    );
    assert!(
        body["error"].as_str().unwrap().contains("by hand"),
        "{body}"
    );

    sqlx::query(
        "WITH b AS (INSERT INTO engine_backends (workspace_id, provider, enabled)
                    SELECT id, 'claude', true FROM workspaces RETURNING id)
         INSERT INTO engine_accounts (backend_id, mode, label) SELECT id, 'key', 'k' FROM b",
    )
    .execute(&pool)
    .await
    .unwrap();
    let (status, _, body) = send(
        &app,
        call("POST", "/v1/site-drafts", json!({"locale":"english"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "bad locale: {body}");
    let (status, _, body) = send(&app, call("POST", "/v1/site-drafts", start)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "start: {body}");
    let uri = format!("/v1/site-drafts/{}", body["id"].as_str().unwrap());
    let (status, _, body) = send(&app, call("GET", &uri, json!(null))).await;
    assert_eq!(status, StatusCode::OK, "poll: {body}");
    assert_eq!(body["status"], "queued");
}

#[sqlx::test(migrations = "../../migrations")]
async fn engine_keys_are_sealed_and_never_returned(pool: PgPool) {
    use openjam_engines::{pool::Pool, secrets::Keyring};
    let keyring = Arc::new(Keyring::generate().0);
    // `app` has no engine pool; this test needs one.
    let app = router(AppState {
        pool: pool.clone(),
        config: Arc::new(Config {
            database_url: "unused in tests".into(),
            bind: "127.0.0.1:0".into(),
            allow_signup: true,
            cookie_secure: false,
            session_days: 30,
            scan_cap_per_day: None,
        }),
        github: None,
        chat: None,
        engines: Some(Pool::new(pool.clone(), keyring.clone())),
    });
    let (_, cookie, _) = send(
        &app,
        json_request(
            "POST",
            "/auth/signup",
            json!({"email":"a@b.co","password":"hunter22"}),
        ),
    )
    .await;
    let cookie = cookie.unwrap();
    let call = |method: &str, body: Value| {
        let mut request = json_request(method, "/v1/engines", body);
        request
            .headers_mut()
            .insert(header::COOKIE, cookie.parse().unwrap());
        request
    };

    let (status, _, body) = send(&app, call("GET", json!(null))).await;
    assert_eq!(status, StatusCode::OK, "list: {body}");
    assert_eq!(body["engines"][0]["provider"], "openai");
    assert_eq!(body["engines"][0]["hasKey"], false);
    assert_eq!(body["engines"][1]["provider"], "claude");

    let secret = "sk-test-secret-123";
    let (status, _, body) = send(
        &app,
        call(
            "PUT",
            json!({"provider":"claude","key":format!(" {secret} ")}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "add: {body}");
    assert_eq!(body["engines"][1]["hasKey"], true);
    assert_eq!(body["engines"][0]["hasKey"], false);
    assert!(!body.to_string().contains(secret), "key leaked: {body}");

    // Replace: one key row, sealed, and it opens to the new value.
    send(
        &app,
        call("PUT", json!({"provider":"claude","key":"sk-second"})),
    )
    .await;
    let rows: Vec<(uuid::Uuid, Vec<u8>)> =
        sqlx::query_as("SELECT id, credential_ciphertext FROM engine_accounts WHERE mode = 'key'")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(rows.len(), 1, "replace keeps one key");
    assert!(!String::from_utf8_lossy(&rows[0].1).contains("sk-second"));
    assert_eq!(
        keyring.open_string(rows[0].0, &rows[0].1).unwrap().expose(),
        "sk-second"
    );

    let (status, _, body) = send(&app, call("PUT", json!({"provider":"claude","key":"a b"}))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "spaces: {body}");
    // Axum's own rejection is plain text, so read the status without parsing a body.
    let rejected = app
        .clone()
        .oneshot(call("PUT", json!({"provider":"gemini","key":"x"})))
        .await
        .unwrap();
    assert!(rejected.status().is_client_error(), "unknown provider");

    let (status, _, body) = send(&app, call("PUT", json!({"provider":"claude","key":null}))).await;
    assert_eq!(status, StatusCode::OK, "remove: {body}");
    assert_eq!(body["engines"][1]["hasKey"], false);
}

#[sqlx::test(migrations = "../../migrations")]
async fn chatgpt_signin_starts_lists_and_removes(pool: PgPool) {
    use openjam_engines::{pool::Pool, secrets::Keyring};
    let app = router(AppState {
        pool: pool.clone(),
        config: Arc::new(Config {
            database_url: "unused in tests".into(),
            bind: "127.0.0.1:0".into(),
            allow_signup: true,
            cookie_secure: false,
            session_days: 30,
            scan_cap_per_day: None,
        }),
        github: None,
        chat: None,
        engines: Some(Pool::new(pool.clone(), Arc::new(Keyring::generate().0))),
    });
    let (_, cookie, _) = send(
        &app,
        json_request(
            "POST",
            "/auth/signup",
            json!({"email":"a@b.co","password":"hunter22"}),
        ),
    )
    .await;
    let cookie = cookie.unwrap();
    let call = |method: &str, uri: &str, body: Value| {
        let mut request = json_request(method, uri, body);
        request
            .headers_mut()
            .insert(header::COOKIE, cookie.parse().unwrap());
        request
    };

    let (status, _, body) = send(&app, call("POST", "/v1/engines/chatgpt/signin", json!({}))).await;
    assert_eq!(status, StatusCode::OK, "start: {body}");
    let url = url::Url::parse(body["authorizeUrl"].as_str().unwrap()).unwrap();
    assert!(url.path().ends_with("/api/accounts/authorize"), "{url}");
    let state: String = url
        .query_pairs()
        .find(|(k, _)| k == "state")
        .unwrap()
        .1
        .into_owned();
    let label: String = sqlx::query_scalar("SELECT label FROM engine_login_flows WHERE state = $1")
        .bind(&state)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(label, "ChatGPT");

    // A state this workspace did not start is refused before anything reaches OpenAI.
    let (status, _, body) = send(
        &app,
        call(
            "POST",
            "/v1/engines/chatgpt/signin/complete",
            json!({"callbackUrl":"http://127.0.0.1:1455/auth/callback?code=x&state=other"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "foreign state: {body}");

    // A finished sign-in: the list shows the account and never its sealed tokens.
    let workspace: uuid::Uuid = sqlx::query_scalar("SELECT workspace_id FROM engine_login_flows")
        .fetch_one(&pool)
        .await
        .unwrap();
    let backend: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO engine_backends (workspace_id, provider) VALUES ($1, 'openai') RETURNING id",
    )
    .bind(workspace)
    .fetch_one(&pool)
    .await
    .unwrap();
    let account: uuid::Uuid = sqlx::query_scalar(
        "INSERT INTO engine_accounts (backend_id, mode, label, credential_ciphertext, identity_email)
         VALUES ($1, 'plan', 'ChatGPT', 'sealed-token', 'me@x.co') RETURNING id",
    )
    .bind(backend)
    .fetch_one(&pool)
    .await
    .unwrap();
    let (status, _, body) = send(&app, call("GET", "/v1/engines", json!(null))).await;
    assert_eq!(status, StatusCode::OK, "list: {body}");
    assert_eq!(body["accounts"][0]["id"], account.to_string());
    assert_eq!(body["accounts"][0]["email"], "me@x.co");
    assert!(
        !body.to_string().contains("sealed-token"),
        "token leaked: {body}"
    );

    let uri = format!("/v1/engines/accounts/{account}");
    let (status, _, body) = send(&app, call("DELETE", &uri, json!(null))).await;
    assert_eq!(status, StatusCode::OK, "remove: {body}");
    assert_eq!(body["accounts"], json!([]));
    let (status, _, _) = send(&app, call("DELETE", &uri, json!(null))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
