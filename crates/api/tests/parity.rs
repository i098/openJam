//! The routes the CLI calls for parity with the hosted app: competitors, prompts, suggestions,
//! plan batches and the spend endpoints. Needs `DATABASE_URL`.

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use openjam_api::{router, state::AppState};
use openjam_core::{config::Config, site_draft};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;

struct Client {
    app: Router,
    key: String,
    project: Uuid,
}

impl Client {
    async fn call(&self, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut request = Request::builder().method(method).uri(uri);
        if !self.key.is_empty() {
            request = request.header(header::AUTHORIZATION, format!("Bearer {}", self.key));
        }
        let body = match body {
            Some(b) => {
                request = request.header(header::CONTENT_TYPE, "application/json");
                Body::from(b.to_string())
            }
            None => Body::empty(),
        };
        let response = self
            .app
            .clone()
            .oneshot(request.body(body).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }
}

async fn setup(pool: PgPool) -> Client {
    let app = router(AppState {
        pool,
        config: Arc::new(Config {
            database_url: String::new(),
            bind: String::new(),
            allow_signup: true,
            cookie_secure: false,
            session_days: 30,
            scan_cap_per_day: None,
        }),
        github: None,
        chat: None,
        engines: None,
    });
    let signup = Request::builder()
        .method("POST")
        .uri("/auth/signup")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({"email": "a@b.co", "password": "hunter22"}).to_string(),
        ))
        .unwrap();
    let response = app.clone().oneshot(signup).await.unwrap();
    let cookie = response.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    let request = Request::builder()
        .method("POST")
        .uri("/v1/api-keys")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::COOKIE, cookie)
        .body(Body::from(json!({"name": "k"}).to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let key = serde_json::from_slice::<Value>(&bytes).unwrap()["key"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut client = Client {
        app,
        key,
        project: Uuid::nil(),
    };
    let (status, project) = client
        .call(
            "POST",
            "/v1/projects",
            Some(json!({"name": "Acme", "domain": "https://acme.com"})),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{project}");
    client.project = project["id"].as_str().unwrap().parse().unwrap();
    client
}

async fn add_model_account(pool: &PgPool) {
    sqlx::query(
        "WITH b AS (INSERT INTO engine_backends (workspace_id, provider, enabled)
                    SELECT id, 'openai', true FROM workspaces RETURNING id)
         INSERT INTO engine_accounts (backend_id, mode, label) SELECT id, 'key', 'k' FROM b",
    )
    .execute(pool)
    .await
    .unwrap();
}

fn names(list: &Value) -> Vec<&str> {
    list["competitors"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["name"].as_str().unwrap())
        .collect()
}

fn texts(list: &Value) -> Vec<&str> {
    list["prompts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["text"].as_str().unwrap())
        .collect()
}

#[sqlx::test(migrations = "../../migrations")]
async fn replace_all_competitors(pool: PgPool) {
    let c = setup(pool).await;
    c.call(
        "POST",
        "/v1/brand/competitors",
        Some(json!({"competitors": ["Old", "Kept"]})),
    )
    .await;
    let (status, body) = c
        .call(
            "PUT",
            "/v1/brand/competitors",
            Some(json!({"competitors": ["Kept", "New"]})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let mut got = names(&body);
    got.sort_unstable();
    assert_eq!(got, ["Kept", "New"]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn remove_several_competitors(pool: PgPool) {
    let c = setup(pool).await;
    c.call(
        "POST",
        "/v1/brand/competitors",
        Some(json!({"competitors": ["A", "B", "C"]})),
    )
    .await;
    let (status, body) = c
        .call(
            "DELETE",
            "/v1/brand/competitors",
            Some(json!({"competitors": ["A", "C", "Unknown"]})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(names(&body), ["B"]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn recalibration_queues_a_site_draft(pool: PgPool) {
    let c = setup(pool.clone()).await;
    let (status, _) = c.call("POST", "/v1/brand/recalibrations", None).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "no model account");
    add_model_account(&pool).await;
    let (status, body) = c.call("POST", "/v1/brand/recalibrations", None).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(body["status"], "queued");
    let (status, draft) = c
        .call(
            "GET",
            &format!("/v1/site-drafts/{}", body["id"].as_str().unwrap()),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{draft}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn replace_all_prompts_archives_the_rest(pool: PgPool) {
    let c = setup(pool).await;
    c.call(
        "POST",
        "/v1/prompts/bulk",
        Some(json!({"prompts": [{"text": "old one"}, {"text": "kept one"}]})),
    )
    .await;
    let (status, body) = c
        .call(
            "PUT",
            "/v1/prompts",
            Some(json!({"prompts": [{"text": "kept one"}, {"text": "new one"}]})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body, json!({"added": 1, "existing": 1, "archived": 1}));
    let (_, list) = c.call("GET", "/v1/prompts", None).await;
    assert_eq!(texts(&list), ["kept one", "new one"]);
}

#[sqlx::test(migrations = "../../migrations")]
async fn list_topics_with_counts(pool: PgPool) {
    let c = setup(pool).await;
    c.call(
        "POST",
        "/v1/prompts/bulk",
        Some(json!({"prompts": [
            {"text": "a", "topic": "pricing"},
            {"text": "b", "topic": "pricing"},
            {"text": "c", "topic": "setup"},
            {"text": "d"}
        ]})),
    )
    .await;
    let (status, body) = c.call("GET", "/v1/prompts/topics", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["topics"],
        json!([{"name": "pricing", "promptCount": 2}, {"name": "setup", "promptCount": 1}])
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn remove_topic_archives_its_prompts(pool: PgPool) {
    let c = setup(pool).await;
    c.call(
        "POST",
        "/v1/prompts/bulk",
        Some(json!({"prompts": [{"text": "a", "topic": "old"}, {"text": "b", "topic": "kept"}]})),
    )
    .await;
    let (status, body) = c.call("DELETE", "/v1/prompts/topics/old", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["archived"], 1);
    let (_, list) = c.call("GET", "/v1/prompts", None).await;
    assert_eq!(texts(&list), ["b"]);
    let (status, _) = c.call("DELETE", "/v1/prompts/topics/old", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn suggest_prompts_queues_a_draft(pool: PgPool) {
    let c = setup(pool.clone()).await;
    add_model_account(&pool).await;
    let (status, body) = c
        .call(
            "POST",
            "/v1/prompts/suggestions",
            Some(json!({"locale": "en-US"})),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let (_, got) = c.call("GET", "/v1/prompts/suggestions", None).await;
    assert_eq!(got["draftId"], body["id"]);
    assert_eq!(got["status"], "queued");
}

fn draft() -> site_draft::Draft {
    site_draft::Draft {
        topics: vec![site_draft::Topic {
            name: "pricing".into(),
            prompts: vec![
                site_draft::DraftPrompt {
                    text: "tracked already".into(),
                    intent: "exploring".into(),
                },
                site_draft::DraftPrompt {
                    text: "fresh idea".into(),
                    intent: "ready_to_buy".into(),
                },
            ],
        }],
        ..Default::default()
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn suggestions_skip_tracked_prompts(pool: PgPool) {
    let c = setup(pool.clone()).await;
    let (status, empty) = c.call("GET", "/v1/prompts/suggestions", None).await;
    assert_eq!(status, StatusCode::OK, "{empty}");
    assert_eq!(empty["status"], "none");
    c.call(
        "POST",
        "/v1/prompts",
        Some(json!({"text": "Tracked already"})),
    )
    .await;
    let id = site_draft::request(&pool, c.project, "en-US", None)
        .await
        .unwrap();
    site_draft::finish(&pool, id, &draft()).await.unwrap();
    let (_, body) = c.call("GET", "/v1/prompts/suggestions", None).await;
    assert_eq!(body["status"], "done");
    assert_eq!(
        body["suggestions"],
        json!([{"text": "fresh idea", "topic": "pricing", "intent": "ready_to_buy"}])
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn dismiss_suggestions(pool: PgPool) {
    let c = setup(pool.clone()).await;
    let id = site_draft::request(&pool, c.project, "en-US", None)
        .await
        .unwrap();
    site_draft::finish(&pool, id, &draft()).await.unwrap();
    let (status, _) = c.call("DELETE", "/v1/prompts/suggestions", None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, body) = c.call("GET", "/v1/prompts/suggestions", None).await;
    assert_eq!(body["status"], "none");
}

#[sqlx::test(migrations = "../../migrations")]
async fn replace_one_prompt_keeps_its_topic(pool: PgPool) {
    let c = setup(pool).await;
    let (_, added) = c
        .call(
            "POST",
            "/v1/prompts",
            Some(json!({"text": "old wording", "topic": "pricing"})),
        )
        .await;
    let old = added["promptId"].as_str().unwrap();
    let (status, body) = c
        .call(
            "POST",
            &format!("/v1/prompts/{old}/replacements"),
            Some(json!({"text": "new wording"})),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["text"], "new wording");
    assert_eq!(body["topic"], "pricing");
    let (_, old) = c.call("GET", &format!("/v1/prompts/{old}"), None).await;
    assert_eq!(old["list"], "archived");
}

#[sqlx::test(migrations = "../../migrations")]
async fn plan_batch_starts_and_skips(pool: PgPool) {
    let c = setup(pool.clone()).await;
    let opp: Uuid = sqlx::query_scalar(
        "INSERT INTO opportunities (project_id, kind, title) VALUES ($1, 'create_page', 'GEO') RETURNING id",
    )
    .bind(c.project)
    .fetch_one(&pool)
    .await
    .unwrap();
    let missing = Uuid::new_v4();
    let (status, body) = c
        .call(
            "POST",
            "/v1/plan-batches",
            Some(json!({"opportunityIds": [opp, missing]})),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(body["accepted"], json!([opp]));
    assert_eq!(body["skipped"][0]["opportunityId"], json!(missing));
    let state: String = sqlx::query_scalar("SELECT state FROM opportunities WHERE id = $1")
        .bind(opp)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(state, "writing");
}

async fn spend(pool: &PgPool, cents: f64) {
    sqlx::query(
        "INSERT INTO usage_ledger (workspace_id, kind, cost_cents)
         SELECT id, 'judge', $1::float8::numeric FROM workspaces",
    )
    .bind(cents)
    .execute(pool)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn credits_read_the_ledger(pool: PgPool) {
    let c = setup(pool.clone()).await;
    spend(&pool, 120.0).await;
    let (status, body) = c.call("GET", "/v1/credits", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["costCentsMonth"], 120.0);
    assert_eq!(body["remainingCentsMonth"], Value::Null);
}

#[sqlx::test(migrations = "../../migrations")]
async fn usage_cap_sets_the_remaining_credit(pool: PgPool) {
    let c = setup(pool.clone()).await;
    spend(&pool, 120.0).await;
    let (status, body) = c
        .call(
            "PUT",
            "/v1/usage/cap",
            Some(json!({"spendCapCentsMonth": 500})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["spendCapCentsMonth"], 500);
    assert_eq!(body["remainingCentsMonth"], 380.0);
    let (status, _) = c
        .call(
            "PUT",
            "/v1/usage/cap",
            Some(json!({"spendCapCentsMonth": -1})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[sqlx::test(migrations = "../../migrations")]
async fn pricing_is_public(pool: PgPool) {
    let mut c = setup(pool).await;
    c.key.clear();
    let (status, body) = c.call("GET", "/v1/pricing", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["plan"], "self_hosted");
    assert!(
        body["models"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["modelPrefix"] == "gpt-5")
    );
}
