//! Site drafts: read the home page, ask the model for a profile draft, store it.

use crate::{Outcome, Services, payload_id, text};
use chrono::{Duration, Utc};
use openjam_core::{
    jobs::Job,
    site_draft,
    usage::{self, UsageEntry},
};
use openjam_engines::{EngineError, router::ModelTier};

const MODEL_TRIES: usize = 2;
pub const NO_MODEL: &str =
    "no OpenAI or Claude account is set; add one in Settings, or fill in the steps by hand";

pub async fn handle(svc: &Services, job: &Job) -> Result<Outcome, String> {
    let id = payload_id(job, "draft_id")?;
    let Some(run) = site_draft::load(&svc.pool, id).await.map_err(text)? else {
        return Ok(Outcome::Done);
    };
    if matches!(run.status.as_str(), "done" | "failed") {
        return Ok(Outcome::Done);
    }
    site_draft::begin(&svc.pool, id).await.map_err(text)?;
    let home = svc.pages.read(&run.site_url).await;
    let page = if home.ok() {
        crate::pages::html_to_text(&home.text)
    } else {
        String::new()
    };
    let (system, user) = site_draft::prompt(&run, &page);
    let stop = |message: String| async move {
        site_draft::fail(&svc.pool, id, &message)
            .await
            .map_err(text)?;
        Ok(Outcome::Done)
    };
    for _ in 0..MODEL_TRIES {
        let routed = match svc
            .router
            .complete(run.workspace_id, ModelTier::Big, &system, &user)
            .await
        {
            Ok(routed) => routed,
            Err(EngineError::RateLimited { retry_at, .. }) => {
                return Ok(Outcome::RetryAt(
                    retry_at.unwrap_or(Utc::now() + Duration::minutes(1)),
                ));
            }
            Err(e @ (EngineError::Timeout | EngineError::Unavailable(_)))
                if job.attempts < job.max_attempts =>
            {
                return Err(e.to_string());
            }
            Err(EngineError::NeedsKey | EngineError::NeedsLogin | EngineError::NotEligible) => {
                return stop(NO_MODEL.into()).await;
            }
            Err(e) => return stop(e.to_string()).await,
        };
        let done = &routed.value;
        usage::record(
            &svc.pool,
            &UsageEntry {
                workspace_id: run.workspace_id,
                project_id: Some(run.project_id),
                kind: "site_draft",
                provider: None,
                model: Some(&done.model),
                backend_id: None,
                tokens_in: done.tokens_in,
                tokens_out: done.tokens_out,
                cost_cents: done.cost_cents.unwrap_or(0.0),
                reference: Some(&id.to_string()),
            },
        )
        .await
        .map_err(text)?;
        if let Some(draft) = site_draft::parse(&done.text, &run.domain) {
            site_draft::finish(&svc.pool, id, &draft)
                .await
                .map_err(text)?;
            return Ok(Outcome::Done);
        }
    }
    stop("the model gave no valid draft; fill in the steps by hand".into()).await
}
