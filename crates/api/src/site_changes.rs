//! `/v1/site-changes`: a file change Jam proposes for the site. Read it, discard it, or open a
//! pull request with it on a GitHub destination.

use crate::error::{ApiError, ApiErrorBody, Error, Result};
use crate::publishing::github_problem;
use crate::{auth::Principal, state::AppState};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use chrono::{DateTime, Utc};
use openjam_publish::delivery::{BRANCH_PREFIX, GithubConfig};
use openjam_publish::github::GithubError;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SiteChange {
    pub id: Uuid,
    pub project_id: Uuid,
    pub kind: String,
    pub title: Option<String>,
    /// The file the change writes, from the repository root.
    pub path: Option<String>,
    /// The line diff to show for review.
    pub diff: Option<String>,
    /// The new file text.
    pub content: Option<String>,
    /// The prompt an agent can follow to make the change by hand.
    pub prompt: Option<String>,
    /// `ready`, `in_review` or `discarded`.
    pub status: String,
    pub pr_url: Option<String>,
    pub created_at: DateTime<Utc>,
}

async fn load(state: &AppState, principal: &Principal, id: Uuid) -> Result<SiteChange> {
    sqlx::query_as(
        "SELECT c.id, c.project_id, c.kind, c.title, c.path, c.diff, c.content, c.prompt, c.status,
                c.pr_url, c.created_at
         FROM site_changes c JOIN projects p ON p.id = c.project_id
         WHERE c.id = $1 AND p.workspace_id = $2",
    )
    .bind(id)
    .bind(principal.workspace_id())
    .fetch_optional(&state.pool)
    .await?
    .ok_or(ApiError(Error::NotFound("site change")))
}

#[utoipa::path(
    get, path = "/v1/site-changes/{changeId}", tag = "Site changes", operation_id = "get_site_change",
    summary = "Get a site change", security(("bearerAuth" = [])),
    params(("changeId" = Uuid, Path, description = "The site change")),
    responses(
        (status = 200, body = SiteChange),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody)
    )
)]
pub async fn get_site_change(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<Json<SiteChange>> {
    Ok(Json(load(&state, &principal, id).await?))
}

#[utoipa::path(
    delete, path = "/v1/site-changes/{changeId}", tag = "Site changes", operation_id = "discard_site_change",
    summary = "Discard a site change", security(("bearerAuth" = [])),
    params(("changeId" = Uuid, Path, description = "The site change")),
    responses(
        (status = 204),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody),
        (status = 409, body = ApiErrorBody, description = "A pull request is open for it")
    )
)]
pub async fn discard_site_change(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    let change = load(&state, &principal, id).await?;
    if change.status == "in_review" {
        return Err(ApiError(Error::Conflict(
            "a pull request is open for this change; close it on GitHub".into(),
        )));
    }
    sqlx::query("UPDATE site_changes SET status = 'discarded' WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Default, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SiteChangePullRequest {
    /// The GitHub destination; the project's first connected one when omitted.
    pub destination_id: Option<Uuid>,
}

#[utoipa::path(
    post, path = "/v1/site-changes/{changeId}/pull-requests", tag = "Site changes", operation_id = "create_site_change_pull_request",
    summary = "Open a pull request with a site change", security(("bearerAuth" = [])),
    params(("changeId" = Uuid, Path, description = "The site change")),
    request_body = SiteChangePullRequest,
    responses(
        (status = 201, body = SiteChange),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody),
        (status = 409, body = ApiErrorBody),
        (status = 422, body = ApiErrorBody, description = "No GitHub destination, or the change has no file")
    )
)]
pub async fn create_site_change_pull_request(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
    body: Option<Json<SiteChangePullRequest>>,
) -> Result<(StatusCode, Json<SiteChange>)> {
    let body = body.map(|b| b.0).unwrap_or_default();
    let change = load(&state, &principal, id).await?;
    if change.status != "ready" {
        return Err(ApiError(Error::Conflict(format!(
            "a {} change cannot open a pull request",
            change.status
        ))));
    }
    let (Some(path), Some(content)) = (&change.path, &change.content) else {
        return Err(ApiError(Error::Unprocessable(
            "this change has no file to write; follow its prompt by hand".into(),
        )));
    };
    let config: Option<serde_json::Value> = sqlx::query_scalar(
        "SELECT config FROM destinations
         WHERE project_id = $1 AND platform = 'github' AND ($2::uuid IS NULL OR id = $2)
           AND config ? 'installationId'
         ORDER BY created_at LIMIT 1",
    )
    .bind(change.project_id)
    .bind(body.destination_id)
    .fetch_optional(&state.pool)
    .await?;
    let config = config
        .as_ref()
        .and_then(GithubConfig::from_value)
        .ok_or_else(|| {
            ApiError(Error::Unprocessable(
                "connect a GitHub destination first".into(),
            ))
        })?;
    let app = state
        .github
        .as_deref()
        .ok_or_else(|| github_problem(GithubError::NotConfigured))?;
    let repo = app
        .repo(config.installation_id, &config.owner, &config.name)
        .await
        .map_err(github_problem)?;
    let base = repo
        .branch_sha(&config.base_branch)
        .await
        .map_err(github_problem)?
        .ok_or_else(|| {
            ApiError::bad(format!("the branch {} does not exist", config.base_branch))
        })?;
    let branch = format!("{BRANCH_PREFIX}change-{}", &id.simple().to_string()[..8]);
    let title = change
        .title
        .clone()
        .unwrap_or_else(|| format!("Update {path}"));
    repo.ensure_branch(&branch, &base)
        .await
        .map_err(github_problem)?;
    repo.put_file(&branch, path, content, &title)
        .await
        .map_err(github_problem)?;
    let pr_body = format!(
        "openJam proposes this change to `{path}`. Review it, then merge.\n\n```diff\n{}\n```",
        change.diff.as_deref().unwrap_or_default()
    );
    let pr = repo
        .open_pr(&branch, &config.base_branch, &title, &pr_body)
        .await
        .map_err(github_problem)?;
    sqlx::query(
        "UPDATE site_changes SET status = 'in_review', branch = $2, pr_url = $3 WHERE id = $1",
    )
    .bind(id)
    .bind(&branch)
    .bind(&pr.url)
    .execute(&state.pool)
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(load(&state, &principal, id).await?),
    ))
}
