use openjam_api::chat::{ChatModel, EngineChat};
use openjam_api::state::AppState;
use openjam_api::{openapi_yaml, router};
use openjam_core::{config::Config, db};
use openjam_engines::{
    Engine, Provider, Router,
    key::KeyEngine,
    pool::Pool,
    router::JudgeModels,
    secrets::Keyring,
    siwc::{OpenaiPlanEngine, Siwc, SiwcConfig},
};
use sqlx::PgPool;
use std::{path::Path, sync::Arc};

const DEFAULT_KEY_FILE: &str = "/var/lib/openjam/master.key";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    // One JSON object per line by default; OPENJAM_LOG_FORMAT=text gives readable lines.
    let logs = tracing_subscriber::fmt().with_env_filter(
        tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
    );
    if std::env::var("OPENJAM_LOG_FORMAT").is_ok_and(|f| f == "text") {
        logs.init();
    } else {
        logs.json().init();
    }

    let config = Config::from_env().map_err(|e| e.to_string())?;
    let pool = db::connect(&config.database_url)
        .await
        .map_err(|e| e.to_string())?;
    db::migrate(&pool).await.map_err(|e| e.to_string())?;

    // Fans events out to the inbox and webhooks, and sends the webhook deliveries.
    openjam_api::dispatch::spawn(pool.clone());
    let bind = config.bind.clone();
    let github = match openjam_publish::github::App::from_env() {
        Ok(app) => app.map(Arc::new),
        Err(e) => {
            tracing::error!("GitHub publishing is off: {e}");
            None
        }
    };
    let engines = engine_pool(&pool).await;
    let state = AppState {
        chat: engines.clone().map(chat_model),
        engines,
        pool,
        config: Arc::new(config),
        github,
    };
    // Fail here rather than on the first request if the contract cannot be built.
    let _ = openapi_yaml();
    let listener = tokio::net::TcpListener::bind(&bind).await?;
    tracing::info!("openJam API on {bind}");
    axum::serve(listener, router(state)).await?;
    Ok(())
}

/// The engine accounts, with the keyring that seals their secrets. `None`: the keyring did not open.
async fn engine_pool(db: &PgPool) -> Option<Pool> {
    let key_file =
        std::env::var("OPENJAM_MASTER_KEY_FILE").unwrap_or_else(|_| DEFAULT_KEY_FILE.into());
    match Keyring::load(db, Path::new(&key_file)).await {
        Ok(k) => Some(Pool::new(db.clone(), Arc::new(k))),
        Err(e) => {
            tracing::error!("chat and engine keys are off: engine secrets do not open: {e}");
            None
        }
    }
}

/// The chat's engines: OpenAI and Claude API keys and OpenAI plan sign-ins, as the worker has.
fn chat_model(pool: Pool) -> Arc<dyn ChatModel> {
    let siwc = Arc::new(Siwc::new(pool.clone(), SiwcConfig::from_env()));
    // shortcut: Claude plan sign-ins run in the runner, which the API cannot reach; chat uses Claude keys only.
    let engines: Vec<Arc<dyn Engine>> = vec![
        Arc::new(KeyEngine::new(Provider::Openai, None)),
        Arc::new(KeyEngine::new(Provider::Claude, None)),
        Arc::new(OpenaiPlanEngine::new(siwc)),
    ];
    Arc::new(EngineChat(Router::new(
        pool,
        engines,
        JudgeModels::from_env(),
    )))
}
