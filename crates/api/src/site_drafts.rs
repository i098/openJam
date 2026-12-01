//! `/v1/site-drafts`: start a model draft of the brand profile from the website, then poll it.

use crate::analytics::find_project;
use crate::error::{ApiError, ApiErrorBody, Error, Result};
use crate::{auth::Principal, state::AppState};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use openjam_core::site_draft::{self, Draft};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateSiteDraft {
    /// The project; newest when omitted.
    pub project_id: Option<Uuid>,
    /// Market and language, for example `en-US` or `de-DE`. Stored on the project.
    pub locale: String,
    /// Who buys from the brand, in the owner's words. The model uses it as a hint.
    pub audience: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SiteDraft {
    pub id: Uuid,
    /// `queued`, `running`, `done` or `failed`.
    pub status: String,
    /// Why the draft failed. The user fills in the steps by hand then.
    pub error: Option<String>,
    /// Set when `status` is `done`.
    pub draft: Option<Draft>,
}

fn valid_locale(s: &str) -> bool {
    let mut parts = s.split('-');
    let lang = parts.next().unwrap_or_default();
    let region = parts.next();
    (2..=3).contains(&lang.len())
        && lang.chars().all(|c| c.is_ascii_lowercase())
        && region.is_none_or(|r| r.len() == 2 && r.chars().all(|c| c.is_ascii_uppercase()))
        && parts.next().is_none()
}

#[utoipa::path(
    post, path = "/v1/site-drafts", tag = "Onboarding", operation_id = "create_site_draft",
    summary = "Draft the brand profile from the website",
    description = "Reads the home page with the workspace's OpenAI or Claude account. Poll the draft until it is `done` or `failed`.",
    security(("bearerAuth" = [])),
    request_body = CreateSiteDraft,
    responses(
        (status = 202, body = SiteDraft),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 422, body = ApiErrorBody, description = "No model account is set")
    )
)]
pub async fn create_site_draft(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<CreateSiteDraft>,
) -> Result<(StatusCode, Json<SiteDraft>)> {
    let project = find_project(&state, &principal, body.project_id).await?;
    start(
        &state,
        &principal,
        project.id,
        &body.locale,
        body.audience.as_deref(),
    )
    .await
}

/// Check the input and the model account, then queue a draft of `project_id`.
pub(crate) async fn start(
    state: &AppState,
    principal: &Principal,
    project_id: Uuid,
    locale: &str,
    audience: Option<&str>,
) -> Result<(StatusCode, Json<SiteDraft>)> {
    let locale = locale.trim();
    if !valid_locale(locale) {
        return Err(ApiError::bad("locale must look like en or en-US"));
    }
    let audience = audience.map(str::trim).filter(|a| !a.is_empty());
    if audience.is_some_and(|a| a.chars().count() > 2000) {
        return Err(ApiError::bad("audience is longer than 2000 characters"));
    }
    let has_model: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM engine_backends b JOIN engine_accounts a ON a.backend_id = b.id
         WHERE b.workspace_id = $1 AND b.enabled AND a.enabled AND b.provider IN ('openai', 'claude'))",
    )
    .bind(principal.workspace_id())
    .fetch_one(&state.pool)
    .await?;
    if !has_model {
        return Err(ApiError(Error::Unprocessable(
            "no OpenAI or Claude account is set; add one in Settings, or fill in the steps by hand"
                .into(),
        )));
    }
    let id = site_draft::request(&state.pool, project_id, locale, audience).await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(SiteDraft {
            id,
            status: "queued".into(),
            error: None,
            draft: None,
        }),
    ))
}

#[utoipa::path(
    get, path = "/v1/site-drafts/{draftId}", tag = "Onboarding", operation_id = "get_site_draft",
    summary = "Get a site draft", security(("bearerAuth" = [])),
    params(("draftId" = Uuid, Path, description = "The draft id")),
    responses(
        (status = 200, body = SiteDraft),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody)
    )
)]
pub async fn get_site_draft(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<Json<SiteDraft>> {
    let row: Option<(String, Option<String>, Option<Value>)> = sqlx::query_as(
        "SELECT d.status, d.error, d.draft FROM site_drafts d JOIN projects p ON p.id = d.project_id
         WHERE d.id = $1 AND p.workspace_id = $2",
    )
    .bind(id)
    .bind(principal.workspace_id())
    .fetch_optional(&state.pool)
    .await?;
    let (status, error, draft) = row.ok_or(Error::NotFound("site draft"))?;
    Ok(Json(SiteDraft {
        id,
        status,
        error,
        draft: draft.and_then(|d| serde_json::from_value(d).ok()),
    }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn locale_shapes() {
        for ok in ["en", "en-US", "pt-BR"] {
            assert!(super::valid_locale(ok), "{ok}");
        }
        for bad in ["", "EN-us", "en-USA", "en-US-x", "english"] {
            assert!(!super::valid_locale(bad), "{bad}");
        }
    }
}
