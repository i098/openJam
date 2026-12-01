use crate::error::{ApiError, Error, Result};
use crate::{auth::Principal, error::ApiErrorBody, state::AppState, types::*};
use axum::{Json, extract::State};

/// The workspace and user the credentials belong to.
#[utoipa::path(
    get, path = "/v1/me", tag = "Meta", operation_id = "get_me",
    summary = "The authenticated workspace and key owner", security(("bearerAuth" = [])),
    responses((status = 200, body = Me), (status = 401, body = ApiErrorBody))
)]
pub async fn get_me(State(state): State<AppState>, principal: Principal) -> Result<Json<Me>> {
    Ok(Json(principal.me(&state.pool).await?))
}

/// Rename the signed-in user. An empty name clears it. An API key cannot rename its owner.
#[utoipa::path(
    patch, path = "/v1/me", tag = "Meta", operation_id = "update_me",
    summary = "Change the signed-in user's name", security(("bearerAuth" = [])), request_body = UpdateMe,
    responses(
        (status = 200, body = Me),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 403, body = ApiErrorBody)
    )
)]
pub async fn update_me(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<UpdateMe>,
) -> Result<Json<Me>> {
    if matches!(principal, Principal::Key(_)) {
        return Err(ApiError(Error::ForbiddenForApiKey));
    }
    let name = body.name.trim();
    if name.chars().count() > 80 {
        return Err(ApiError::bad("name must be at most 80 characters"));
    }
    sqlx::query("UPDATE users SET name = NULLIF($2, '') WHERE id = $1")
        .bind(principal.user_id())
        .bind(name)
        .execute(&state.pool)
        .await?;
    let mut me = principal.me(&state.pool).await?;
    me.user.name = (!name.is_empty()).then(|| name.to_string());
    Ok(Json(me))
}

/// The usage ledger: scans today and cost, with the optional daily scan cap.
#[utoipa::path(
    get, path = "/v1/usage", tag = "Usage", operation_id = "get_usage",
    summary = "Usage and the daily scan cap", security(("bearerAuth" = [])),
    responses((status = 200, body = Usage), (status = 401, body = ApiErrorBody))
)]
pub async fn get_usage(State(state): State<AppState>, principal: Principal) -> Result<Json<Usage>> {
    let workspace_id = principal.workspace_id();
    let (scans_today, today, month): (i64, f64, f64) = sqlx::query_as(
        "SELECT
             count(*) FILTER (WHERE kind = 'scan'),
             COALESCE(sum(cost_cents) FILTER (WHERE at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0)::float8,
             COALESCE(sum(cost_cents) FILTER (WHERE at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0)::float8
         FROM usage_ledger WHERE workspace_id = $1",
    )
    .bind(workspace_id)
    .fetch_one(&state.pool)
    .await?;
    let entries: Vec<UsageEntry> = sqlx::query_as(
        "SELECT at, kind, provider, model, project_id, cost_cents::float8 AS cost_cents
         FROM usage_ledger WHERE workspace_id = $1 ORDER BY at DESC, id DESC LIMIT 100",
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(Usage {
        entries,
        scans_today,
        scan_cap_per_day: state.config.scan_cap_per_day,
        cost_cents_today: today,
        cost_cents_month: month,
    }))
}

/// The spend of this install. Self-hosted: no plan and no payment, only the usage ledger and the
/// optional monthly spend cap the engine router enforces.
#[derive(Debug, serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Billing {
    /// Always `self_hosted`.
    pub plan: &'static str,
    /// Always `false`: you pay the model providers directly.
    pub payment_required: bool,
    pub cost_cents_month: f64,
    /// `null`: no cap.
    pub spend_cap_cents_month: Option<i32>,
    /// What is left under the cap this month. `null`: no cap.
    pub remaining_cents_month: Option<f64>,
}

async fn billing(state: &AppState, workspace_id: uuid::Uuid) -> Result<Billing> {
    let (cap, month): (Option<i32>, f64) = sqlx::query_as(
        "SELECT w.spend_cap_cents_month,
                COALESCE((SELECT sum(cost_cents) FROM usage_ledger
                  WHERE workspace_id = w.id
                    AND at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0)::float8
         FROM workspaces w WHERE w.id = $1",
    )
    .bind(workspace_id)
    .fetch_one(&state.pool)
    .await?;
    Ok(Billing {
        plan: "self_hosted",
        payment_required: false,
        cost_cents_month: month,
        spend_cap_cents_month: cap,
        remaining_cents_month: cap.map(|c| (f64::from(c) - month).max(0.0)),
    })
}

#[utoipa::path(
    get, path = "/v1/billing", tag = "Billing", operation_id = "get_billing",
    summary = "The plan and the month's spend", security(("bearerAuth" = [])),
    responses((status = 200, body = Billing), (status = 401, body = ApiErrorBody))
)]
pub async fn get_billing(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Billing>> {
    Ok(Json(billing(&state, principal.workspace_id()).await?))
}

/// The credit balance: what is left under the monthly spend cap.
#[utoipa::path(
    get, path = "/v1/credits", tag = "Credits", operation_id = "get_credits",
    summary = "What is left under the spend cap", security(("bearerAuth" = [])),
    responses((status = 200, body = Billing), (status = 401, body = ApiErrorBody))
)]
pub async fn get_credits(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<Billing>> {
    Ok(Json(billing(&state, principal.workspace_id()).await?))
}

#[derive(Debug, serde::Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UsageCap {
    /// The monthly spend cap in cents; `null` removes it. Model calls stop at the cap.
    pub spend_cap_cents_month: Option<i32>,
}

#[utoipa::path(
    put, path = "/v1/usage/cap", tag = "Usage", operation_id = "set_usage_cap",
    summary = "Set the monthly spend cap", security(("bearerAuth" = [])),
    request_body = UsageCap,
    responses(
        (status = 200, body = Billing),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody)
    )
)]
pub async fn set_usage_cap(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<UsageCap>,
) -> Result<Json<Billing>> {
    if body.spend_cap_cents_month.is_some_and(|c| c < 0) {
        return Err(ApiError::bad("spendCapCentsMonth must be 0 or more"));
    }
    sqlx::query("UPDATE workspaces SET spend_cap_cents_month = $2 WHERE id = $1")
        .bind(principal.workspace_id())
        .bind(body.spend_cap_cents_month)
        .execute(&state.pool)
        .await?;
    Ok(Json(billing(&state, principal.workspace_id()).await?))
}

#[derive(Debug, serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ModelPrice {
    /// Model names that start with this prefix use this price.
    pub model_prefix: &'static str,
    pub input_usd_per_million_tokens: f64,
    pub output_usd_per_million_tokens: f64,
}

#[derive(Debug, serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Pricing {
    /// Always `self_hosted`: openJam charges nothing.
    pub plan: &'static str,
    /// The list prices the usage ledger uses to cost each model call.
    pub models: Vec<ModelPrice>,
}

#[utoipa::path(
    get, path = "/v1/pricing", tag = "Pricing", operation_id = "get_pricing",
    summary = "The model prices the usage ledger uses",
    responses((status = 200, body = Pricing))
)]
pub async fn get_pricing() -> Json<Pricing> {
    Json(Pricing {
        plan: "self_hosted",
        models: openjam_engines::prices::PRICES
            .iter()
            .map(|&(model_prefix, input, output)| ModelPrice {
                model_prefix,
                input_usd_per_million_tokens: input,
                output_usd_per_million_tokens: output,
            })
            .collect(),
    })
}
