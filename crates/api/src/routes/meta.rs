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
