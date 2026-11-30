use crate::error::{ApiError, Error, Result};
use crate::{auth::Principal, error::ApiErrorBody, state::AppState, types::*};
use axum::{
    Json,
    extract::{Path, State},
};
use uuid::Uuid;

/// The workspace's projects that are not archived, newest first.
#[utoipa::path(
    get, path = "/v1/projects", tag = "Projects", operation_id = "list_projects",
    summary = "List projects", security(("bearerAuth" = [])),
    responses(
        (status = 200, body = ProjectList),
        (status = 401, body = ApiErrorBody)
    )
)]
pub async fn list_projects(
    State(state): State<AppState>,
    principal: Principal,
) -> Result<Json<ProjectList>> {
    let projects: Vec<ProjectSummary> = sqlx::query_as(
        "SELECT id, name, domain, site_url, status, created_at FROM projects
         WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at DESC",
    )
    .bind(principal.workspace_id())
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(ProjectList { projects }))
}

#[utoipa::path(
    post, path = "/v1/projects", tag = "Projects", operation_id = "create_project",
    summary = "Create a project", security(("bearerAuth" = [])), request_body = CreateProject,
    responses(
        (status = 201, body = ProjectSummary),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 409, body = ApiErrorBody)
    )
)]
pub async fn create_project(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<CreateProject>,
) -> Result<(axum::http::StatusCode, Json<ProjectSummary>)> {
    let name = body.name.trim().to_string();
    if name.is_empty() || name.len() > 80 {
        return Err(ApiError::bad("name must be 1 to 80 characters"));
    }
    let domain = body
        .domain
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_lowercase();
    let valid = domain.len() <= 253
        && domain.contains('.')
        && !domain.contains(char::is_whitespace)
        && domain
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '/'));
    if !valid {
        return Err(ApiError::bad(
            "domain must be a host name, for example acme.com",
        ));
    }
    let site_url = body.site_url.unwrap_or_else(|| format!("https://{domain}"));
    let project: ProjectSummary = sqlx::query_as(
        "INSERT INTO projects (workspace_id, name, domain, site_url) VALUES ($1, $2, $3, $4)
         RETURNING id, name, domain, site_url, status, created_at",
    )
    .bind(principal.workspace_id())
    .bind(&name)
    .bind(&domain)
    .bind(&site_url)
    .fetch_one(&state.pool)
    .await?;
    Ok((axum::http::StatusCode::CREATED, Json(project)))
}

async fn project(state: &AppState, principal: &Principal, id: Uuid) -> Result<ProjectSummary> {
    sqlx::query_as(
        "SELECT id, name, domain, site_url, status, created_at FROM projects
         WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL",
    )
    .bind(id)
    .bind(principal.workspace_id())
    .fetch_optional(&state.pool)
    .await?
    .ok_or(ApiError(Error::NotFound("project")))
}

#[utoipa::path(
    get, path = "/v1/projects/{projectId}", tag = "Projects", operation_id = "get_project",
    summary = "Get a project", security(("bearerAuth" = [])),
    params(("projectId" = Uuid, Path)),
    responses(
        (status = 200, body = ProjectSummary),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody)
    )
)]
pub async fn get_project(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<Json<ProjectSummary>> {
    Ok(Json(project(&state, &principal, id).await?))
}

#[utoipa::path(
    patch, path = "/v1/projects/{projectId}", tag = "Projects", operation_id = "update_project",
    summary = "Rename a project", security(("bearerAuth" = [])), request_body = UpdateProject,
    params(("projectId" = Uuid, Path)),
    responses(
        (status = 200, body = ProjectSummary),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody)
    )
)]
pub async fn update_project(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateProject>,
) -> Result<Json<ProjectSummary>> {
    let name = body.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(ApiError::bad("name must be 1 to 80 characters"));
    }
    sqlx::query(
        "UPDATE projects SET name = $3 WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL",
    )
    .bind(id)
    .bind(principal.workspace_id())
    .bind(name)
    .execute(&state.pool)
    .await?;
    Ok(Json(project(&state, &principal, id).await?))
}

/// Archive the project: it leaves every list, and its data stays in the database.
#[utoipa::path(
    delete, path = "/v1/projects/{projectId}", tag = "Projects", operation_id = "archive_project",
    summary = "Delete (archive) a project", security(("bearerAuth" = [])),
    params(("projectId" = Uuid, Path)),
    responses(
        (status = 204),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody)
    )
)]
pub async fn archive_project(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<axum::http::StatusCode> {
    let done = sqlx::query(
        "UPDATE projects SET archived_at = now() WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL",
    )
    .bind(id)
    .bind(principal.workspace_id())
    .execute(&state.pool)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError(Error::NotFound("project")));
    }
    Ok(axum::http::StatusCode::NO_CONTENT)
}
