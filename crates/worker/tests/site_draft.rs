//! A site draft through a fake model and a fixed web: the worker reads the home page, sends it to
//! the model and stores the cleaned draft. Without a model account the draft fails with a message
//! the wizard shows. Needs `DATABASE_URL`; each test gets its own database.

use async_trait::async_trait;
use openjam_core::{actions::Fetched, site_draft};
use openjam_engines::{
    Account, AccountMode, Completion, CompletionRequest, Engine, EngineAnswer, EngineError,
    EngineRequest, Provider, Router, Secret, pool::Pool, router::JudgeModels, secrets::Keyring,
};
use openjam_worker::{Services, pages::PageReader, run_one};
use sqlx::PgPool;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

/// Replies with a fixed draft and keeps the last user message.
#[derive(Default)]
struct FakeModel(Mutex<String>);

#[async_trait]
impl Engine for FakeModel {
    fn provider(&self) -> Provider {
        Provider::Openai
    }
    fn mode(&self) -> AccountMode {
        AccountMode::Key
    }
    async fn run(&self, _: &Account, _: &EngineRequest) -> Result<EngineAnswer, EngineError> {
        Err(EngineError::Unavailable("not used".into()))
    }
    async fn complete(
        &self,
        _: &Account,
        request: &CompletionRequest,
    ) -> Result<Completion, EngineError> {
        *self.0.lock().unwrap() = request.user.clone();
        let text = serde_json::json!({
            "companyName": "Acme CRM",
            "description": "A CRM for small teams.",
            "audiences": [{"title": "Shop owners", "description": "Run a team of five"}],
            "competitors": [{"name": "Rival", "domain": "rival.example"},
                            {"name": "Acme CRM", "domain": "www.acme.example"}],
            "topics": [{"name": "Choosing a CRM", "prompts": [
                {"text": "best crm for small teams", "intent": "exploring"},
                {"text": "crm that syncs with email", "intent": "pain_point"}]}]
        });
        Ok(Completion {
            text: format!("```json\n{text}\n```"),
            tokens_in: 100,
            tokens_out: 50,
            cost_cents: Some(0.2),
            model: request.model.clone(),
        })
    }
}

struct Home;

#[async_trait]
impl PageReader for Home {
    async fn read(&self, url: &str) -> Fetched {
        Fetched {
            url: url.into(),
            status: Some(200),
            text: "<html><body><h1>Acme CRM</h1><p>Contacts for teams.</p></body></html>".into(),
        }
    }
}

async fn setup(pool: &PgPool, model: Arc<FakeModel>, with_key: bool) -> (Services, Uuid) {
    let workspace: Uuid =
        sqlx::query_scalar("INSERT INTO workspaces (name) VALUES ('w') RETURNING id")
            .fetch_one(pool)
            .await
            .unwrap();
    let project: Uuid = sqlx::query_scalar(
        "INSERT INTO projects (workspace_id, name, domain, site_url)
         VALUES ($1, 'Acme CRM', 'acme.example', 'https://acme.example') RETURNING id",
    )
    .bind(workspace)
    .fetch_one(pool)
    .await
    .unwrap();
    let (keyring, _) = Keyring::generate();
    let engines = Pool::new(pool.clone(), Arc::new(keyring));
    if with_key {
        engines
            .add_key(
                workspace,
                Provider::Openai,
                "a",
                &Secret::new("sk-a".to_owned()),
            )
            .await
            .unwrap();
    }
    let svc = Services {
        pool: pool.clone(),
        router: Router::new(engines, vec![model], JudgeModels::default()),
        scan_cap_per_day: None,
        pages: Arc::new(Home),
    };
    (svc, project)
}

#[sqlx::test(migrations = "../../migrations")]
async fn drafts_the_profile_from_the_home_page(pool: PgPool) {
    let model = Arc::new(FakeModel::default());
    let (svc, project) = setup(&pool, model.clone(), true).await;
    let id = site_draft::request(&pool, project, "de-DE", Some("teams of five"))
        .await
        .unwrap();
    while run_one(&svc, "test").await.unwrap() {}

    let (status, draft, locale): (String, serde_json::Value, String) = sqlx::query_as(
        "SELECT d.status, d.draft, p.locale FROM site_drafts d JOIN projects p ON p.id = d.project_id
         WHERE d.id = $1",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(status, "done");
    assert_eq!(locale, "de-DE", "the market is stored on the project");
    let draft: site_draft::Draft = serde_json::from_value(draft).unwrap();
    assert_eq!(draft.company_name, "Acme CRM");
    assert_eq!(
        draft.competitors.len(),
        1,
        "the brand is dropped: {draft:?}"
    );
    assert_eq!(draft.topics[0].prompts.len(), 2);
    let sent = model.0.lock().unwrap().clone();
    assert!(
        sent.contains("Contacts for teams."),
        "page text sent: {sent}"
    );
    assert!(sent.contains("de-DE") && sent.contains("teams of five"));
    let kind: String = sqlx::query_scalar("SELECT kind FROM usage_ledger")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(kind, "site_draft");
}

#[sqlx::test(migrations = "../../migrations")]
async fn no_model_account_fails_with_a_message(pool: PgPool) {
    let (svc, project) = setup(&pool, Arc::new(FakeModel::default()), false).await;
    let id = site_draft::request(&pool, project, "en-US", None)
        .await
        .unwrap();
    while run_one(&svc, "test").await.unwrap() {}
    let (status, error): (String, Option<String>) =
        sqlx::query_as("SELECT status, error FROM site_drafts WHERE id = $1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(status, "failed");
    assert!(error.unwrap().contains("by hand"));
}
