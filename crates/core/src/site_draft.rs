//! Site drafts for onboarding: a model reads the brand's home page and proposes a profile,
//! competitors, audiences, topics and starter prompts. The worker makes the call; the prompt,
//! the reply parser and the storage are here. The draft is only a suggestion: the setup wizard
//! shows it for edits and saves what the user keeps through the brand and prompt routes.

use crate::{Result, jobs};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

pub const QUEUE_SITE_DRAFT: &str = "site_draft";
/// Characters of home page text sent to the model.
const PAGE_CHARS: usize = 6000;
const MAX_COMPETITORS: usize = 5;
const MAX_AUDIENCES: usize = 5;
const MAX_TOPICS: usize = 8;
const MAX_PROMPTS: usize = 50;
pub const INTENTS: [&str; 3] = ["pain_point", "exploring", "ready_to_buy"];

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct Draft {
    pub company_name: String,
    pub description: String,
    pub audiences: Vec<Audience>,
    pub competitors: Vec<Competitor>,
    pub topics: Vec<Topic>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(default)]
pub struct Audience {
    pub title: String,
    pub description: String,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(default)]
pub struct Competitor {
    pub name: String,
    pub domain: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(default)]
pub struct Topic {
    pub name: String,
    pub prompts: Vec<DraftPrompt>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(default)]
pub struct DraftPrompt {
    pub text: String,
    /// One of `INTENTS`.
    pub intent: String,
}

#[derive(Debug, FromRow)]
pub struct Run {
    pub id: Uuid,
    pub project_id: Uuid,
    pub workspace_id: Uuid,
    pub name: String,
    pub domain: String,
    pub site_url: String,
    pub locale: String,
    pub audience: Option<String>,
    pub status: String,
}

/// Store the market and language on the project, add a draft and queue its job.
pub async fn request(
    pool: &PgPool,
    project_id: Uuid,
    locale: &str,
    audience: Option<&str>,
) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE projects SET locale = $2 WHERE id = $1")
        .bind(project_id)
        .bind(locale)
        .execute(&mut *tx)
        .await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO site_drafts (project_id, locale, audience) VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(project_id)
    .bind(locale)
    .bind(audience)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    jobs::enqueue(
        pool,
        QUEUE_SITE_DRAFT,
        &json!({ "draft_id": id }),
        Some(&id.to_string()),
        None,
    )
    .await?;
    Ok(id)
}

pub async fn load(pool: &PgPool, id: Uuid) -> Result<Option<Run>> {
    Ok(sqlx::query_as(
        "SELECT d.id, d.project_id, p.workspace_id, p.name, p.domain, p.site_url, d.locale,
                d.audience, d.status
         FROM site_drafts d JOIN projects p ON p.id = d.project_id WHERE d.id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?)
}

pub async fn begin(pool: &PgPool, id: Uuid) -> Result<()> {
    sqlx::query("UPDATE site_drafts SET status = 'running' WHERE id = $1 AND status = 'queued'")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn finish(pool: &PgPool, id: Uuid, draft: &Draft) -> Result<()> {
    sqlx::query(
        "UPDATE site_drafts SET status = 'done', draft = $2, error = NULL, finished_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(json!(draft))
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn fail(pool: &PgPool, id: Uuid, error: &str) -> Result<()> {
    sqlx::query(
        "UPDATE site_drafts SET status = 'failed', error = $2, finished_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(error)
    .execute(pool)
    .await?;
    Ok(())
}

/// The system and user messages. `page` is the home page as plain text; empty when it did not load.
pub fn prompt(run: &Run, page: &str) -> (String, String) {
    let system = format!(
        "You set up AI search tracking for a brand. Read its home page and reply with one JSON \
         object only, in this shape: {{\"companyName\":\"string\",\"description\":\"two sentences \
         on what the company does\",\"audiences\":[{{\"title\":\"string\",\"description\":\"string\"}}],\
         \"competitors\":[{{\"name\":\"string\",\"domain\":\"example.com\"}}],\"topics\":[{{\"name\":\
         \"string\",\"prompts\":[{{\"text\":\"a question a buyer asks an AI assistant\",\"intent\":\
         \"pain_point|exploring|ready_to_buy\"}}]}}]}}. Give up to {MAX_AUDIENCES} audiences, up to \
         {MAX_COMPETITORS} real competitors that are not the brand, 3 to 6 topics, and 4 to 8 \
         prompts for each topic. Prompts must not name the brand. Write all text in the language \
         and for the market of the locale."
    );
    let page: String = page.chars().take(PAGE_CHARS).collect();
    let mut user = format!(
        "Brand: {}\nWebsite: {}\nLocale: {}\n",
        run.name, run.domain, run.locale
    );
    if let Some(a) = run.audience.as_deref().filter(|a| !a.trim().is_empty()) {
        user.push_str(&format!("The buyers, in the owner's words: {}\n", a.trim()));
    }
    if page.trim().is_empty() {
        user.push_str("The home page did not load. Use what you know about the website.\n");
    } else {
        user.push_str(&format!("Home page text:\n{page}\n"));
    }
    (system, user)
}

fn clip(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

/// Read a model reply. Empty items, the brand itself as a competitor, unknown intents and items
/// past the limits are dropped. `None`: the reply holds no JSON object.
pub fn parse(reply: &str, own_domain: &str) -> Option<Draft> {
    let (start, end) = (reply.find('{')?, reply.rfind('}')?);
    let raw: Draft = serde_json::from_str(reply.get(start..=end)?).ok()?;
    let own = own_domain.trim_start_matches("www.").to_lowercase();
    let audiences = raw
        .audiences
        .iter()
        .map(|a| Audience {
            title: clip(&a.title, 120),
            description: clip(&a.description, 500),
        })
        .filter(|a| !a.title.is_empty())
        .take(MAX_AUDIENCES)
        .collect();
    let competitors = raw
        .competitors
        .iter()
        .filter_map(|c| {
            let name = clip(&c.name, 120);
            let domain = c
                .domain
                .as_deref()
                .map(|d| {
                    let d = d.trim().to_lowercase();
                    let d = d
                        .trim_start_matches("https://")
                        .trim_start_matches("http://");
                    clip(d.trim_start_matches("www.").trim_end_matches('/'), 200)
                })
                .filter(|d| !d.is_empty());
            let is_own = domain.as_deref() == Some(own.as_str());
            (!name.is_empty() && !is_own).then_some(Competitor { name, domain })
        })
        .take(MAX_COMPETITORS)
        .collect();
    let mut left = MAX_PROMPTS;
    let mut topics = Vec::new();
    for t in raw.topics.iter().take(MAX_TOPICS) {
        let prompts: Vec<DraftPrompt> = t
            .prompts
            .iter()
            .map(|p| DraftPrompt {
                text: clip(&p.text, 500),
                intent: p.intent.trim().to_lowercase(),
            })
            .filter(|p| !p.text.is_empty())
            .map(|mut p| {
                if !INTENTS.contains(&p.intent.as_str()) {
                    p.intent = "exploring".into();
                }
                p
            })
            .take(left)
            .collect();
        let name = clip(&t.name, 120);
        if name.is_empty() || prompts.is_empty() {
            continue;
        }
        left -= prompts.len();
        topics.push(Topic { name, prompts });
    }
    Some(Draft {
        company_name: clip(&raw.company_name, 120),
        description: clip(&raw.description, 2000),
        audiences,
        competitors,
        topics,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_cleans_the_reply() {
        let reply = r#"Here it is: {"companyName":" Acme ","description":"CRM for teams.",
            "audiences":[{"title":"Owners","description":"Small shops"},{"title":" "}],
            "competitors":[{"name":"Rival","domain":"https://www.Rival.example/"},
                           {"name":"Acme","domain":"acme.example"},{"name":""}],
            "topics":[{"name":"CRM","prompts":[{"text":"best crm?","intent":"Exploring"},
                                               {"text":"crm price","intent":"other"},{"text":""}]},
                      {"name":"Empty","prompts":[]}]} done"#;
        let d = parse(reply, "www.acme.example").expect("json");
        assert_eq!(d.company_name, "Acme");
        assert_eq!(d.audiences.len(), 1);
        assert_eq!(
            d.competitors,
            [Competitor {
                name: "Rival".into(),
                domain: Some("rival.example".into())
            }],
            "the brand is not its own competitor"
        );
        assert_eq!(d.topics.len(), 1, "a topic with no prompts is dropped");
        let intents: Vec<_> = d.topics[0]
            .prompts
            .iter()
            .map(|p| p.intent.as_str())
            .collect();
        assert_eq!(intents, ["exploring", "exploring"]);
    }

    #[test]
    fn parse_caps_prompts_and_rejects_non_json() {
        let prompts: Vec<_> = (0..40)
            .map(|i| json!({"text": format!("q{i}"), "intent": "ready_to_buy"}))
            .collect();
        let topics: Vec<_> = (0..3)
            .map(|i| json!({"name": format!("t{i}"), "prompts": prompts}))
            .collect();
        let d = parse(&json!({ "topics": topics }).to_string(), "x.example").unwrap();
        let total: usize = d.topics.iter().map(|t| t.prompts.len()).sum();
        assert_eq!(total, MAX_PROMPTS);
        assert_eq!(d.topics.len(), 2);
        assert!(parse("no json here", "x.example").is_none());
    }
}
