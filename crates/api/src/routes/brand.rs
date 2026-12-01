//! `/v1/brand`: the brand profile versions and the pinned competitors.

use crate::analytics::find_project;
use crate::auth::Principal;
use crate::error::{ApiError, ApiErrorBody, Error, Result};
use crate::state::AppState;
use axum::{Json, extract::State};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct BrandCompetitor {
    pub name: String,
    pub domain: Option<String>,
    pub aliases: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct BrandProfile {
    /// 0 when the brand profile has no saved version yet.
    pub version: i32,
    pub positioning: Option<String>,
    pub audience: Option<String>,
    pub product_description: Option<String>,
    /// The brand voice agents write in.
    pub tone: Option<String>,
    /// Short standing instructions for every agent run, at most 3,000 characters.
    pub preferences: Option<String>,
    /// Long background text agents read before they write, at most 50,000 characters.
    pub briefing: Option<String>,
    /// The competitor names, in the order they were added.
    pub competitors: Vec<String>,
    pub competitor_roster: Vec<BrandCompetitor>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBrand {
    pub positioning: Option<String>,
    pub audience: Option<String>,
    pub product_description: Option<String>,
    pub tone: Option<String>,
    pub preferences: Option<String>,
    pub briefing: Option<String>,
    /// The version the edit started from. When it is not the newest version, the save fails
    /// with 409 and nothing changes.
    pub base_version: Option<i32>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AddCompetitors {
    pub competitors: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CompetitorList {
    pub competitors: Vec<BrandCompetitorRow>,
}

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct BrandCompetitorRow {
    pub name: String,
    pub domain: Option<String>,
    pub aliases: Vec<String>,
    pub pinned_at: Option<DateTime<Utc>>,
}

async fn roster(state: &AppState, project_id: Uuid) -> Result<Vec<BrandCompetitor>> {
    let rows: Vec<BrandCompetitorRow> = sqlx::query_as(
        "SELECT name, domain, aliases, pinned_at FROM competitors
         WHERE project_id = $1 ORDER BY pinned_at NULLS LAST, name",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| BrandCompetitor {
            name: r.name,
            domain: r.domain,
            aliases: r.aliases,
        })
        .collect())
}

#[utoipa::path(
    get, path = "/v1/brand", tag = "Brand", operation_id = "get_brand",
    summary = "Get the brand profile", security(("bearerAuth" = [])),
    params(("projectId" = Option<Uuid>, Query, description = "The project; newest when omitted")),
    responses((status = 200, body = BrandProfile), (status = 401, body = ApiErrorBody))
)]
pub async fn get_brand(
    State(state): State<AppState>,
    principal: Principal,
    axum::extract::Query(query): axum::extract::Query<BrandQuery>,
) -> Result<Json<BrandProfile>> {
    let project = find_project(&state, &principal, query.project_id).await?;
    type Row = (
        i32,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let row: Option<Row> = sqlx::query_as(
        "SELECT version, positioning, audience, product_description, tone, preferences, briefing
         FROM brand_profiles
         WHERE project_id = $1 ORDER BY version DESC LIMIT 1",
    )
    .bind(project.id)
    .fetch_optional(&state.pool)
    .await?;
    let roster = roster(&state, project.id).await?;
    let (version, positioning, audience, product_description, tone, preferences, briefing) =
        row.unwrap_or_default();
    Ok(Json(BrandProfile {
        version,
        positioning,
        audience,
        product_description,
        tone,
        preferences,
        briefing,
        competitors: roster.iter().map(|c| c.name.clone()).collect(),
        competitor_roster: roster,
    }))
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[serde(rename_all = "camelCase")]
#[into_params(parameter_in = Query)]
pub struct BrandQuery {
    pub project_id: Option<Uuid>,
}

/// Save a new brand profile version. Fields left out keep their last value; an empty string
/// clears a field.
#[utoipa::path(
    patch, path = "/v1/brand", tag = "Brand", operation_id = "update_brand",
    summary = "Update the brand profile", security(("bearerAuth" = [])),
    params(("projectId" = Option<Uuid>, Query, description = "The project; newest when omitted")),
    request_body = UpdateBrand,
    responses(
        (status = 200, body = BrandProfile),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 409, body = ApiErrorBody)
    )
)]
pub async fn update_brand(
    State(state): State<AppState>,
    principal: Principal,
    axum::extract::Query(query): axum::extract::Query<BrandQuery>,
    Json(body): Json<UpdateBrand>,
) -> Result<Json<BrandProfile>> {
    let project = find_project(&state, &principal, query.project_id).await?;
    let limits = [
        ("positioning", &body.positioning, 2000),
        ("audience", &body.audience, 2000),
        ("productDescription", &body.product_description, 2000),
        ("tone", &body.tone, 2000),
        ("preferences", &body.preferences, 3000),
        ("briefing", &body.briefing, 50_000),
    ];
    for (name, value, max) in limits {
        if value.as_ref().is_some_and(|v| v.chars().count() > max) {
            return Err(ApiError::bad(format!(
                "{name} is longer than {max} characters"
            )));
        }
    }
    let trim = |v: Option<String>| v.map(|s| s.trim().to_owned());
    // One statement: the version check and the insert see the same newest row.
    let saved = sqlx::query(
        "WITH prev AS (SELECT * FROM brand_profiles WHERE project_id = $1
                       ORDER BY version DESC LIMIT 1)
         INSERT INTO brand_profiles
             (project_id, version, positioning, audience, product_description, tone,
              content_style, excluded_topics, not_confused_with, preferences, briefing)
         SELECT $1, COALESCE(p.version, 0) + 1,
                CASE WHEN $2::text IS NULL THEN p.positioning ELSE NULLIF($2, '') END,
                CASE WHEN $3::text IS NULL THEN p.audience ELSE NULLIF($3, '') END,
                CASE WHEN $4::text IS NULL THEN p.product_description ELSE NULLIF($4, '') END,
                CASE WHEN $5::text IS NULL THEN p.tone ELSE NULLIF($5, '') END,
                p.content_style,
                COALESCE(p.excluded_topics, '{}'),
                COALESCE(p.not_confused_with, '{}'),
                CASE WHEN $6::text IS NULL THEN p.preferences ELSE NULLIF($6, '') END,
                CASE WHEN $7::text IS NULL THEN p.briefing ELSE NULLIF($7, '') END
         FROM (SELECT 1) one LEFT JOIN prev p ON true
         WHERE $8::int IS NULL OR COALESCE(p.version, 0) = $8",
    )
    .bind(project.id)
    .bind(trim(body.positioning))
    .bind(trim(body.audience))
    .bind(trim(body.product_description))
    .bind(trim(body.tone))
    .bind(trim(body.preferences))
    .bind(trim(body.briefing))
    .bind(body.base_version)
    .execute(&state.pool)
    .await;
    let conflict = || {
        ApiError(Error::Conflict(
            "the brand profile changed since you opened it; reload to see the newest version"
                .to_owned(),
        ))
    };
    match saved {
        // A parallel save took the same version number first.
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => return Err(conflict()),
        Err(e) => return Err(e.into()),
        Ok(done) if done.rows_affected() == 0 => return Err(conflict()),
        Ok(_) => {}
    }
    let profile = get_brand(
        State(state),
        principal,
        axum::extract::Query(BrandQuery {
            project_id: Some(project.id),
        }),
    )
    .await?;
    Ok(profile)
}

#[utoipa::path(
    get, path = "/v1/brand/competitors", tag = "Brand", operation_id = "list_brand_competitors",
    summary = "List the pinned competitors", security(("bearerAuth" = [])),
    params(("projectId" = Option<Uuid>, Query, description = "The project; newest when omitted")),
    responses((status = 200, body = CompetitorList), (status = 401, body = ApiErrorBody))
)]
pub async fn list_brand_competitors(
    State(state): State<AppState>,
    principal: Principal,
    axum::extract::Query(query): axum::extract::Query<BrandQuery>,
) -> Result<Json<CompetitorList>> {
    let project = find_project(&state, &principal, query.project_id).await?;
    let competitors: Vec<BrandCompetitorRow> = sqlx::query_as(
        "SELECT name, domain, aliases, pinned_at FROM competitors
         WHERE project_id = $1 ORDER BY pinned_at NULLS LAST, name",
    )
    .bind(project.id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(CompetitorList { competitors }))
}

/// Pin competitors. Adding a name that is pinned already keeps its row.
#[utoipa::path(
    post, path = "/v1/brand/competitors", tag = "Brand", operation_id = "add_brand_competitors",
    summary = "Add competitors", security(("bearerAuth" = [])),
    params(("projectId" = Option<Uuid>, Query, description = "The project; newest when omitted")),
    request_body = AddCompetitors,
    responses(
        (status = 200, body = CompetitorList),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody)
    )
)]
pub async fn add_brand_competitors(
    State(state): State<AppState>,
    principal: Principal,
    axum::extract::Query(query): axum::extract::Query<BrandQuery>,
    Json(body): Json<AddCompetitors>,
) -> Result<Json<CompetitorList>> {
    let project = find_project(&state, &principal, query.project_id).await?;
    let names = clean_names(&body.competitors)?;
    if names.is_empty() {
        return Err(ApiError::bad("competitors must hold at least one name"));
    }
    let mut tx = state.pool.begin().await?;
    for name in &names {
        sqlx::query(
            "INSERT INTO competitors (project_id, name, pinned_at) VALUES ($1, $2, now())
             ON CONFLICT (project_id, name) DO UPDATE
             SET pinned_at = COALESCE(competitors.pinned_at, now())",
        )
        .bind(project.id)
        .bind(name)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    list_brand_competitors(
        State(state),
        principal,
        axum::extract::Query(BrandQuery {
            project_id: Some(project.id),
        }),
    )
    .await
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RenameCompetitor {
    pub name: String,
}

/// Rename a competitor. Recorded answers that named the old name move to the new one, so its
/// history stays on one leaderboard row.
#[utoipa::path(
    patch, path = "/v1/brand/competitors/{name}", tag = "Brand", operation_id = "update_brand_competitor",
    summary = "Rename a competitor", security(("bearerAuth" = [])),
    params(
        ("name" = String, Path, description = "The competitor's current name"),
        ("projectId" = Option<Uuid>, Query, description = "The project; newest when omitted")
    ),
    request_body = RenameCompetitor,
    responses(
        (status = 200, body = CompetitorList),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody),
        (status = 409, body = ApiErrorBody)
    )
)]
pub async fn update_brand_competitor(
    State(state): State<AppState>,
    principal: Principal,
    axum::extract::Path(old): axum::extract::Path<String>,
    axum::extract::Query(query): axum::extract::Query<BrandQuery>,
    Json(body): Json<RenameCompetitor>,
) -> Result<Json<CompetitorList>> {
    let project = find_project(&state, &principal, query.project_id).await?;
    let name = body.name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(ApiError::bad("name must be 1 to 120 characters"));
    }
    let mut tx = state.pool.begin().await?;
    if name != old {
        let taken: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM competitors WHERE project_id = $1 AND name = $2)",
        )
        .bind(project.id)
        .bind(name)
        .fetch_one(&mut *tx)
        .await?;
        if taken {
            return Err(ApiError(Error::Conflict(format!(
                "a competitor named {name} exists already"
            ))));
        }
    }
    let renamed =
        sqlx::query("UPDATE competitors SET name = $3 WHERE project_id = $1 AND name = $2")
            .bind(project.id)
            .bind(&old)
            .bind(name)
            .execute(&mut *tx)
            .await?;
    if renamed.rows_affected() == 0 {
        return Err(ApiError(Error::NotFound("competitor")));
    }
    sqlx::query(
        "UPDATE answer_brands b SET name = $3
         FROM answers a JOIN prompts p ON p.id = a.prompt_id
         WHERE a.id = b.answer_id AND p.project_id = $1 AND b.name = $2 AND NOT b.owned
           AND NOT EXISTS (SELECT 1 FROM answer_brands o WHERE o.answer_id = b.answer_id AND o.name = $3)",
    )
    .bind(project.id)
    .bind(&old)
    .bind(name)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    list_brand_competitors(
        State(state),
        principal,
        axum::extract::Query(BrandQuery {
            project_id: Some(project.id),
        }),
    )
    .await
}

/// Stop tracking a competitor. Recorded answers keep naming it.
#[utoipa::path(
    delete, path = "/v1/brand/competitors/{name}", tag = "Brand", operation_id = "remove_brand_competitor",
    summary = "Remove a competitor", security(("bearerAuth" = [])),
    params(
        ("name" = String, Path, description = "The competitor's name"),
        ("projectId" = Option<Uuid>, Query, description = "The project; newest when omitted")
    ),
    responses(
        (status = 200, body = CompetitorList),
        (status = 401, body = ApiErrorBody),
        (status = 404, body = ApiErrorBody)
    )
)]
pub async fn remove_brand_competitor(
    State(state): State<AppState>,
    principal: Principal,
    axum::extract::Path(name): axum::extract::Path<String>,
    axum::extract::Query(query): axum::extract::Query<BrandQuery>,
) -> Result<Json<CompetitorList>> {
    let project = find_project(&state, &principal, query.project_id).await?;
    let removed = sqlx::query("DELETE FROM competitors WHERE project_id = $1 AND name = $2")
        .bind(project.id)
        .bind(&name)
        .execute(&state.pool)
        .await?;
    if removed.rows_affected() == 0 {
        return Err(ApiError(Error::NotFound("competitor")));
    }
    list_brand_competitors(
        State(state),
        principal,
        axum::extract::Query(BrandQuery {
            project_id: Some(project.id),
        }),
    )
    .await
}

/// Trimmed, non-empty names of at most 120 characters.
fn clean_names(raw: &[String]) -> Result<Vec<String>> {
    let mut names = Vec::new();
    for raw in raw {
        let name = raw.trim();
        if name.is_empty() {
            continue;
        }
        if name.chars().count() > 120 {
            return Err(ApiError::bad(
                "a competitor name is longer than 120 characters",
            ));
        }
        names.push(name.to_owned());
    }
    Ok(names)
}

/// Replace the competitor list: the names given are pinned, every other competitor is removed.
/// An empty list removes them all. Recorded answers keep naming removed competitors.
#[utoipa::path(
    put, path = "/v1/brand/competitors", tag = "Brand", operation_id = "pin_competitors",
    summary = "Replace all competitors", security(("bearerAuth" = [])),
    params(("projectId" = Option<Uuid>, Query, description = "The project; newest when omitted")),
    request_body = AddCompetitors,
    responses(
        (status = 200, body = CompetitorList),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody)
    )
)]
pub async fn pin_competitors(
    State(state): State<AppState>,
    principal: Principal,
    axum::extract::Query(query): axum::extract::Query<BrandQuery>,
    Json(body): Json<AddCompetitors>,
) -> Result<Json<CompetitorList>> {
    let project = find_project(&state, &principal, query.project_id).await?;
    let names = clean_names(&body.competitors)?;
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM competitors WHERE project_id = $1 AND NOT (name = ANY($2))")
        .bind(project.id)
        .bind(&names)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO competitors (project_id, name, pinned_at) SELECT $1, n, now() FROM unnest($2::text[]) n
         ON CONFLICT (project_id, name) DO UPDATE SET pinned_at = COALESCE(competitors.pinned_at, now())",
    )
    .bind(project.id)
    .bind(&names)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    list_brand_competitors(
        State(state),
        principal,
        axum::extract::Query(BrandQuery {
            project_id: Some(project.id),
        }),
    )
    .await
}

/// Remove the named competitors. Names that are not tracked are skipped.
#[utoipa::path(
    delete, path = "/v1/brand/competitors", tag = "Brand", operation_id = "unpin_competitors",
    summary = "Remove competitors", security(("bearerAuth" = [])),
    params(("projectId" = Option<Uuid>, Query, description = "The project; newest when omitted")),
    request_body = AddCompetitors,
    responses(
        (status = 200, body = CompetitorList),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody)
    )
)]
pub async fn unpin_competitors(
    State(state): State<AppState>,
    principal: Principal,
    axum::extract::Query(query): axum::extract::Query<BrandQuery>,
    Json(body): Json<AddCompetitors>,
) -> Result<Json<CompetitorList>> {
    let project = find_project(&state, &principal, query.project_id).await?;
    let names = clean_names(&body.competitors)?;
    if names.is_empty() {
        return Err(ApiError::bad("competitors must hold at least one name"));
    }
    sqlx::query("DELETE FROM competitors WHERE project_id = $1 AND name = ANY($2)")
        .bind(project.id)
        .bind(&names)
        .execute(&state.pool)
        .await?;
    list_brand_competitors(
        State(state),
        principal,
        axum::extract::Query(BrandQuery {
            project_id: Some(project.id),
        }),
    )
    .await
}

#[derive(Debug, Default, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Recalibration {
    pub project_id: Option<Uuid>,
    /// Market and language; the project's locale when omitted.
    pub locale: Option<String>,
    /// Who buys from the brand, as a hint for the model.
    pub audience: Option<String>,
}

/// Read the website again and draft a new brand profile, competitors and prompts. Poll the
/// draft under `/v1/site-drafts/{draftId}`; nothing changes until you save what you keep.
#[utoipa::path(
    post, path = "/v1/brand/recalibrations", tag = "Brand", operation_id = "recalibrate_brand",
    summary = "Draft the brand again from the website", security(("bearerAuth" = [])),
    request_body = Recalibration,
    responses(
        (status = 202, body = crate::site_drafts::SiteDraft),
        (status = 400, body = ApiErrorBody),
        (status = 401, body = ApiErrorBody),
        (status = 422, body = ApiErrorBody, description = "No model account is set")
    )
)]
pub async fn recalibrate_brand(
    State(state): State<AppState>,
    principal: Principal,
    body: Option<Json<Recalibration>>,
) -> Result<(axum::http::StatusCode, Json<crate::site_drafts::SiteDraft>)> {
    let body = body.map(|b| b.0).unwrap_or_default();
    let project = find_project(&state, &principal, body.project_id).await?;
    let locale = match body.locale {
        Some(l) => l,
        None => {
            sqlx::query_scalar("SELECT locale FROM projects WHERE id = $1")
                .bind(project.id)
                .fetch_one(&state.pool)
                .await?
        }
    };
    crate::site_drafts::start(
        &state,
        &principal,
        project.id,
        &locale,
        body.audience.as_deref(),
    )
    .await
}
