//! The workspace's engine API keys. A key is sealed with the keyring on write and never returned.

use crate::error::{ApiError, ApiErrorBody, Error, Result};
use crate::{
    auth::{Principal, Role},
    state::AppState,
};
use axum::{Json, extract::State};
use chrono::{DateTime, Utc};
use openjam_engines::{Provider, Secret, pool::Pool};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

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

#[derive(Debug, Serialize, ToSchema)]
pub struct EngineList {
    pub engines: Vec<EngineState>,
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
    Ok(EngineList { engines })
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
    // An API key is made by an owner, so it may set keys; a dashboard member may not.
    if let Principal::Session(s) = &principal
        && s.role != Role::Owner
    {
        return Err(ApiError(Error::Forbidden));
    }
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
