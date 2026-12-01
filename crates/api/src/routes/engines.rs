//! The workspace's engine API keys and ChatGPT plan sign-ins. Secrets are sealed with the keyring
//! on write and never returned.

use crate::error::{ApiError, ApiErrorBody, Error, Result};
use crate::{
    auth::{Principal, Role},
    state::AppState,
};
use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, Utc};
use openjam_engines::{
    Provider, Secret,
    pool::Pool,
    siwc::{Siwc, SiwcConfig},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

/// The engines the chat and the site draft use.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum EngineProvider {
    Openai,
    Claude,
}

impl From<EngineProvider> for Provider {
    fn from(p: EngineProvider) -> Self {
        match p {
            EngineProvider::Openai => Provider::Openai,
            EngineProvider::Claude => Provider::Claude,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct EngineState {
    pub provider: EngineProvider,
    /// True when the workspace has an API key for this provider.
    pub has_key: bool,
    /// When the key was added.
    pub key_added_at: Option<DateTime<Utc>>,
}

/// A plan sign-in. Its tokens are never returned.
#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PlanAccount {
    pub id: Uuid,
    pub provider: String,
    pub label: String,
    pub email: Option<String>,
    pub enabled: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct EngineList {
    pub engines: Vec<EngineState>,
    /// The plan sign-ins of the workspace.
    pub accounts: Vec<PlanAccount>,
}

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct ChatgptSigninStart {
    /// The account name. Default `ChatGPT`. Use the same label again to sign in again.
    pub label: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ChatgptSignin {
    /// Open this address in a browser and sign in.
    pub authorize_url: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ChatgptSigninComplete {
    /// The full address the browser went to after the sign-in.
    pub callback_url: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct EngineKeyChange {
    pub provider: EngineProvider,
    /// The new API key, which replaces the current one. `null` removes the key.
    pub key: Option<String>,
}

fn pool(state: &AppState) -> Result<&Pool> {
    state.engines.as_ref().ok_or_else(|| {
        ApiError(Error::Unprocessable(
            "engine secrets do not open on this server; check OPENJAM_MASTER_KEY_FILE".into(),
        ))
    })
}

async fn list(pool: &Pool, principal: &Principal) -> Result<EngineList> {
    let keys = pool.key_providers(principal.workspace_id()).await?;
    let engines = [EngineProvider::Openai, EngineProvider::Claude]
        .into_iter()
        .map(|provider| {
            let added = keys
                .iter()
                .find(|(p, _)| p == Provider::from(provider).as_str())
                .map(|(_, at)| *at);
            EngineState {
                provider,
                has_key: added.is_some(),
                key_added_at: added,
            }
        })
        .collect();
    let accounts = sqlx::query_as(
        "SELECT a.id, b.provider, a.label, a.identity_email AS email, a.enabled, a.created_at
         FROM engine_accounts a JOIN engine_backends b ON a.backend_id = b.id
         WHERE b.workspace_id = $1 AND a.mode = 'plan' ORDER BY a.created_at",
    )
    .bind(principal.workspace_id())
    .fetch_all(pool.db())
    .await?;
    Ok(EngineList { engines, accounts })
}

/// An owner session or an API key (made by an owner) may change engines; a dashboard member may not.
fn require_owner(principal: &Principal) -> Result<()> {
    match principal {
        Principal::Session(s) if s.role != Role::Owner => Err(ApiError(Error::Forbidden)),
        _ => Ok(()),
    }
}

/// The OpenAI and Claude engines and whether each has an API key. Keys are never returned.
#[utoipa::path(
    get, path = "/v1/engines", tag = "Engines", operation_id = "get_engines",
    summary = "List engines", security(("bearerAuth" = [])),
    responses(
        (status = 200, body = EngineList),
        (status = 401, body = ApiErrorBody),
        (status = 422, body = ApiErrorBody)
    )
)]
pub async fn get_engines(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<EngineList>> {
    Ok(Json(list(pool(&state)?, &principal).await?))
}

/// Set or remove the API key of one engine. An owner session or an API key may do this.
#[utoipa::path(
    put, path = "/v1/engines", tag = "Engines", operation_id = "put_engines",
    summary = "Set or remove an engine API key", security(("bearerAuth" = [])),
    request_body = EngineKeyChange,
    responses(
        (status = 200, body = EngineList),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 403, body = ApiErrorBody),
        (status = 422, body = ApiErrorBody)
    )
)]
pub async fn put_engines(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<EngineKeyChange>,
) -> Result<Json<EngineList>> {
    require_owner(&principal)?;
    let key = match body.key.as_deref().map(str::trim) {
        None => None,
        Some(k) if k.is_empty() || k.len() > 500 || k.chars().any(char::is_whitespace) => {
            return Err(ApiError::bad(
                "key must be 1 to 500 characters with no spaces",
            ));
        }
        Some(k) => Some(Secret::new(k)),
    };
    let pool = pool(&state)?;
    let workspace = principal.workspace_id();
    let provider = Provider::from(body.provider);
    // shortcut: remove then add is not one transaction; a failed add leaves no key, and the user retries.
    pool.remove_keys(workspace, provider).await?;
    if let Some(key) = &key {
        pool.add_key(workspace, provider, "API key", key).await?;
    }
    Ok(Json(list(pool, &principal).await?))
}

/// Start a ChatGPT plan sign-in. Open `authorizeUrl`, sign in, then send the address the browser
/// went to (`POST /v1/engines/chatgpt/signin/complete`). The flow ends after 10 minutes.
#[utoipa::path(
    post, path = "/v1/engines/chatgpt/signin", tag = "Engines", operation_id = "start_chatgpt_signin",
    summary = "Start a ChatGPT plan sign-in", security(("bearerAuth" = [])),
    request_body = ChatgptSigninStart,
    responses(
        (status = 200, body = ChatgptSignin),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 403, body = ApiErrorBody),
        (status = 422, body = ApiErrorBody)
    )
)]
pub async fn start_chatgpt_signin(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<ChatgptSigninStart>,
) -> Result<Json<ChatgptSignin>> {
    require_owner(&principal)?;
    let label = body.label.as_deref().map_or("ChatGPT", str::trim);
    if label.is_empty() || label.len() > 80 {
        return Err(ApiError::bad("label must be 1 to 80 characters"));
    }
    // The user starts the sign-in to let openJam run prompts on the plan, so consent is given.
    let start = siwc(&state)?
        .start_login(principal.workspace_id(), label, true)
        .await
        .map_err(ApiError::bad)?;
    Ok(Json(ChatgptSignin {
        authorize_url: start.authorize_url,
    }))
}

/// Finish a ChatGPT plan sign-in with the address the browser went to. A sign-in works once.
#[utoipa::path(
    post, path = "/v1/engines/chatgpt/signin/complete", tag = "Engines",
    operation_id = "complete_chatgpt_signin",
    summary = "Finish a ChatGPT plan sign-in", security(("bearerAuth" = [])),
    request_body = ChatgptSigninComplete,
    responses(
        (status = 200, body = EngineList),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 403, body = ApiErrorBody),
        (status = 422, body = ApiErrorBody)
    )
)]
pub async fn complete_chatgpt_signin(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<ChatgptSigninComplete>,
) -> Result<Json<EngineList>> {
    require_owner(&principal)?;
    let siwc = siwc(&state)?;
    // The flow row names its workspace; only that workspace may finish it.
    let flow_state = url::Url::parse(body.callback_url.trim())
        .ok()
        .and_then(|u| {
            u.query_pairs()
                .find(|(k, _)| k == "state")
                .map(|(_, v)| v.into_owned())
        })
        .unwrap_or_default();
    let ours: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM engine_login_flows WHERE state = $1 AND workspace_id = $2)",
    )
    .bind(&flow_state)
    .bind(principal.workspace_id())
    .fetch_one(&state.pool)
    .await?;
    if !ours {
        return Err(ApiError::bad("This sign-in does not match. Start again."));
    }
    siwc.complete_login(&body.callback_url)
        .await
        .map_err(ApiError::bad)?;
    Ok(Json(list(pool(&state)?, &principal).await?))
}

/// Remove a plan sign-in and its sealed tokens.
#[utoipa::path(
    delete, path = "/v1/engines/accounts/{accountId}", tag = "Engines",
    operation_id = "remove_engine_account",
    summary = "Remove a plan sign-in", security(("bearerAuth" = [])),
    params(("accountId" = Uuid, Path, description = "The plan account to remove")),
    responses(
        (status = 200, body = EngineList),
        (status = 401, body = ApiErrorBody),
        (status = 403, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody),
        (status = 422, body = ApiErrorBody)
    )
)]
pub async fn remove_engine_account(
    State(state): State<AppState>,
    principal: Principal,
    Path(account_id): Path<Uuid>,
) -> Result<Json<EngineList>> {
    require_owner(&principal)?;
    let pool = pool(&state)?;
    let removed = sqlx::query(
        "DELETE FROM engine_accounts a USING engine_backends b
         WHERE a.id = $1 AND a.backend_id = b.id AND b.workspace_id = $2 AND a.mode = 'plan'",
    )
    .bind(account_id)
    .bind(principal.workspace_id())
    .execute(pool.db())
    .await?
    .rows_affected();
    if removed == 0 {
        return Err(ApiError(Error::NotFound("engine account")));
    }
    Ok(Json(list(pool, &principal).await?))
}

fn siwc(state: &AppState) -> Result<Siwc> {
    Ok(Siwc::new(pool(state)?.clone(), SiwcConfig::from_env()))
}
