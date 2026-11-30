//! `/v1/chat/*`: chat threads per workspace, the model reply as server-sent events, and a tool
//! loop over the MCP tools. A tool that changes data waits for the user to approve it.
//!
//! The model gets the tool list in its instructions and answers with plain text, or with one
//! JSON object `{"tool": "<name>", "arguments": {...}}` to call a tool. The routes are not in the
//! OpenAPI contract, so the chat cannot become a tool of itself (or approve its own calls).

use crate::error::{ApiError, Error, Result};
use crate::{auth::Principal, state::AppState};
use async_trait::async_trait;
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{
        IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use openjam_engines::{EngineError, Provider, router::ModelTier};
use openjam_mcp::{CallOutcome, Toolbox};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sqlx::PgPool;
use std::{convert::Infallible, fmt::Write, sync::Arc};
use tokio::sync::mpsc;
use uuid::Uuid;

/// Model calls in one reply before the loop stops.
const MAX_STEPS: usize = 8;
/// The part of a tool result or a CSV the model reads.
const MAX_TEXT: usize = 8_000;

/// The LLM behind the chat: the engine router in the API, a fake in tests.
#[async_trait]
pub trait ChatModel: Send + Sync {
    /// The providers the workspace can chat with, in the order `auto` tries them.
    async fn providers(&self, pool: &PgPool, workspace_id: Uuid) -> Result<Vec<Provider>>;
    async fn reply(
        &self,
        workspace_id: Uuid,
        providers: &[Provider],
        system: &str,
        transcript: &str,
    ) -> std::result::Result<String, EngineError>;
}

/// The chat model of a running install: the workspace's OpenAI and Claude accounts.
pub struct EngineChat(pub openjam_engines::Router);

#[async_trait]
impl ChatModel for EngineChat {
    async fn providers(&self, pool: &PgPool, workspace_id: Uuid) -> Result<Vec<Provider>> {
        let rows: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT b.provider FROM engine_backends b
             JOIN engine_accounts a ON a.backend_id = b.id AND a.enabled
             WHERE b.workspace_id = $1 AND b.enabled AND b.provider IN ('openai', 'claude')
             ORDER BY b.provider DESC",
        )
        .bind(workspace_id)
        .fetch_all(pool)
        .await?;
        Ok(rows.iter().filter_map(|p| p.parse().ok()).collect())
    }

    async fn reply(
        &self,
        workspace_id: Uuid,
        providers: &[Provider],
        system: &str,
        transcript: &str,
    ) -> std::result::Result<String, EngineError> {
        self.0
            .complete_on(workspace_id, providers, ModelTier::Big, system, transcript)
            .await
            .map(|r| r.value.text)
    }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/v1/chat/models", get(list_models))
        .route("/v1/chat/threads", get(list_threads).post(create_thread))
        .route(
            "/v1/chat/threads/{id}",
            get(get_thread).delete(delete_thread),
        )
        .route("/v1/chat/threads/{id}/messages", post(post_message))
        .route(
            "/v1/chat/threads/{id}/tool-calls/{message_id}",
            post(decide_tool_call),
        )
}

// ---- shapes ---------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    id: Uuid,
    title: Option<String>,
    model: String,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    id: Uuid,
    role: String,
    content: String,
    tool_name: Option<String>,
    tool_args: Option<Value>,
    /// `pending` until approved or denied, then `done`, `failed` or `denied`.
    tool_status: Option<String>,
    attachments: Value,
    created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct NewThread {
    title: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub struct Attachment {
    name: String,
    /// `csv` or `image`.
    kind: String,
    /// The CSV text. Images carry none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text: Option<String>,
}

#[derive(Deserialize)]
pub struct NewMessage {
    content: String,
    /// `auto`, `openai` or `claude`. Kept on the thread.
    model: Option<String>,
    #[serde(default)]
    attachments: Vec<Attachment>,
}

#[derive(Deserialize)]
pub struct Decision {
    approve: bool,
}

// ---- routes ---------------------------------------------------------------------------------

fn model_of(state: &AppState) -> Result<&Arc<dyn ChatModel>> {
    state.chat.as_ref().ok_or_else(no_engine)
}

fn no_engine() -> ApiError {
    ApiError(Error::Unprocessable(
        "chat needs an engine: add an OpenAI or Claude API key or sign-in, then try again".into(),
    ))
}

async fn list_models(State(state): State<AppState>, principal: Principal) -> Result<Json<Value>> {
    let providers = match &state.chat {
        Some(m) => m.providers(&state.pool, principal.workspace_id()).await?,
        None => Vec::new(),
    };
    let models: Vec<Value> = providers
        .iter()
        .map(|p| json!({ "id": p.as_str() }))
        .collect();
    Ok(Json(json!({ "models": models })))
}

async fn list_threads(State(state): State<AppState>, principal: Principal) -> Result<Json<Value>> {
    let rows: Vec<(Uuid, Option<String>, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, title, model, updated_at FROM chat_threads
         WHERE workspace_id = $1 AND user_id = $2 ORDER BY updated_at DESC LIMIT 100",
    )
    .bind(principal.workspace_id())
    .bind(principal.user_id())
    .fetch_all(&state.pool)
    .await?;
    let threads: Vec<Thread> = rows
        .into_iter()
        .map(|(id, title, model, updated_at)| Thread {
            id,
            title,
            model,
            updated_at,
        })
        .collect();
    Ok(Json(json!({ "threads": threads })))
}

async fn create_thread(
    State(state): State<AppState>,
    principal: Principal,
    Json(body): Json<NewThread>,
) -> Result<(StatusCode, Json<Thread>)> {
    let title = body
        .title
        .map(|t| clip(t.trim(), 80))
        .filter(|t| !t.is_empty());
    let (id, updated_at): (Uuid, DateTime<Utc>) = sqlx::query_as(
        "INSERT INTO chat_threads (workspace_id, user_id, title) VALUES ($1, $2, $3)
         RETURNING id, updated_at",
    )
    .bind(principal.workspace_id())
    .bind(principal.user_id())
    .bind(&title)
    .fetch_one(&state.pool)
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(Thread {
            id,
            title,
            model: "auto".into(),
            updated_at,
        }),
    ))
}

/// The thread's model, if the caller owns it.
async fn own_thread(
    pool: &PgPool,
    principal: &Principal,
    id: Uuid,
) -> Result<(Option<String>, String)> {
    sqlx::query_as(
        "SELECT title, model FROM chat_threads WHERE id = $1 AND workspace_id = $2 AND user_id = $3",
    )
    .bind(id)
    .bind(principal.workspace_id())
    .bind(principal.user_id())
    .fetch_optional(pool)
    .await?
    .ok_or(ApiError(Error::NotFound("thread")))
}

async fn messages(pool: &PgPool, thread_id: Uuid) -> Result<Vec<Message>> {
    Ok(sqlx::query_as(
        "SELECT id, role, content, tool_name, tool_args, tool_status, attachments, created_at
         FROM chat_messages WHERE thread_id = $1 ORDER BY seq",
    )
    .bind(thread_id)
    .fetch_all(pool)
    .await?)
}

async fn get_thread(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    let (title, model) = own_thread(&state.pool, &principal, id).await?;
    let messages = messages(&state.pool, id).await?;
    Ok(Json(
        json!({ "id": id, "title": title, "model": model, "messages": messages }),
    ))
}

async fn delete_thread(
    State(state): State<AppState>,
    principal: Principal,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    own_thread(&state.pool, &principal, id).await?;
    sqlx::query("DELETE FROM chat_threads WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The header that lets a tool call act as the caller.
fn credential(headers: &HeaderMap) -> Result<(HeaderName, HeaderValue)> {
    [header::AUTHORIZATION, header::COOKIE]
        .into_iter()
        .find_map(|name| headers.get(&name).cloned().map(|v| (name, v)))
        .ok_or(ApiError(Error::Unauthorized))
}

async fn post_message(
    State(state): State<AppState>,
    Extension(tools): Extension<Toolbox>,
    principal: Principal,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(body): Json<NewMessage>,
) -> Result<Response> {
    let content = body.content.trim().to_string();
    if content.is_empty() && body.attachments.is_empty() {
        return Err(ApiError::bad("write a message"));
    }
    if body
        .attachments
        .iter()
        .any(|a| a.kind != "csv" && a.kind != "image")
    {
        return Err(ApiError::bad("attach a CSV file or an image"));
    }
    let (title, mut model) = own_thread(&state.pool, &principal, id).await?;
    if let Some(m) = body.model {
        if m != "auto" && m.parse::<Provider>().is_err() {
            return Err(ApiError::bad("model must be auto, openai or claude"));
        }
        model = m;
    }
    let turn = Turn::start(&state, tools, &principal, &headers, id, &model).await?;
    let pending: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM chat_messages WHERE thread_id = $1 AND tool_status = 'pending')",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await?;
    if pending {
        return Err(ApiError(Error::Conflict(
            "approve or deny the waiting tool call first".into(),
        )));
    }
    let title = title.unwrap_or_else(|| clip(&content, 60));
    sqlx::query("UPDATE chat_threads SET title = $2, model = $3, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(&title)
        .bind(&model)
        .execute(&state.pool)
        .await?;
    let message = insert(
        &state.pool,
        id,
        "user",
        &content,
        None,
        None,
        &serde_json::to_value(&body.attachments).unwrap_or_else(|_| json!([])),
    )
    .await?;
    Ok(turn.stream(vec![message]))
}

async fn decide_tool_call(
    State(state): State<AppState>,
    Extension(tools): Extension<Toolbox>,
    principal: Principal,
    headers: HeaderMap,
    Path((id, message_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<Decision>,
) -> Result<Response> {
    let (_, model) = own_thread(&state.pool, &principal, id).await?;
    let turn = Turn::start(&state, tools, &principal, &headers, id, &model).await?;
    let next = if body.approve { "done" } else { "denied" };
    // Claim the call: a second click finds it no longer pending.
    let claimed: Option<(String, Value)> = sqlx::query_as(
        "UPDATE chat_messages SET tool_status = $3
         WHERE id = $1 AND thread_id = $2 AND tool_status = 'pending'
         RETURNING tool_name, tool_args",
    )
    .bind(message_id)
    .bind(id)
    .bind(next)
    .fetch_optional(&state.pool)
    .await?
    .map(|(n, a): (Option<String>, Option<Value>)| {
        (n.unwrap_or_default(), a.unwrap_or(Value::Null))
    });
    let Some((name, args)) = claimed else {
        return Err(ApiError(Error::Conflict(
            "this tool call is not waiting".into(),
        )));
    };
    let message = if body.approve {
        turn.run_tool(message_id, &name, &args).await?
    } else {
        update_tool(
            &state.pool,
            message_id,
            "denied",
            "The user denied this tool call.",
        )
        .await?
    };
    Ok(turn.stream(vec![message]))
}

// ---- the tool loop --------------------------------------------------------------------------

/// One reply in progress: what the loop needs once the request is gone.
pub struct Turn {
    pool: PgPool,
    model: Arc<dyn ChatModel>,
    tools: Toolbox,
    credential: (HeaderName, HeaderValue),
    workspace_id: Uuid,
    thread_id: Uuid,
    providers: Vec<Provider>,
}

/// What the model asked for.
#[derive(Debug, PartialEq)]
enum Step {
    Answer(String),
    Tool {
        name: String,
        arguments: Map<String, Value>,
    },
}

impl Turn {
    async fn start(
        state: &AppState,
        tools: Toolbox,
        principal: &Principal,
        headers: &HeaderMap,
        thread_id: Uuid,
        model: &str,
    ) -> Result<Self> {
        let chat = model_of(state)?.clone();
        let configured = chat
            .providers(&state.pool, principal.workspace_id())
            .await?;
        let providers: Vec<Provider> = match model.parse::<Provider>() {
            Ok(p) => configured.into_iter().filter(|c| *c == p).collect(),
            Err(_) => configured,
        };
        if providers.is_empty() {
            return Err(no_engine());
        }
        Ok(Self {
            pool: state.pool.clone(),
            model: chat,
            tools,
            credential: credential(headers)?,
            workspace_id: principal.workspace_id(),
            thread_id,
            providers,
        })
    }

    /// Send `first`, run the loop in the background and stream each new message. The loop
    /// keeps going and saves its messages if the client goes away.
    fn stream(self, first: Vec<Message>) -> Response {
        let (tx, rx) = mpsc::channel::<Event>(16);
        tokio::spawn(async move {
            for m in &first {
                let _ = tx.send(message_event(m)).await;
            }
            if let Err(e) = self.run(&tx).await {
                let body = json!({ "code": e.0.code(), "error": e.0.public_message() });
                let _ = tx
                    .send(Event::default().event("error").data(body.to_string()))
                    .await;
            }
            let _ = tx.send(Event::default().event("done").data("{}")).await;
        });
        let events = futures_util::stream::unfold(rx, |mut rx| async move {
            rx.recv().await.map(|e| (Ok::<_, Infallible>(e), rx))
        });
        let mut response = Sse::new(events)
            .keep_alive(KeepAlive::default())
            .into_response();
        response
            .headers_mut()
            .insert("x-accel-buffering", HeaderValue::from_static("no"));
        response
    }

    /// Ask the model until it answers, asks for an approval, or runs out of steps.
    pub async fn run(&self, tx: &mpsc::Sender<Event>) -> Result<()> {
        let system = system_prompt(&self.tools);
        for _ in 0..MAX_STEPS {
            let history = messages(&self.pool, self.thread_id).await?;
            let text = self
                .model
                .reply(
                    self.workspace_id,
                    &self.providers,
                    &system,
                    &transcript(&history),
                )
                .await
                .map_err(|e| ApiError(Error::Unprocessable(format!("{} ({})", e, e.code()))))?;
            let message = match parse_step(&text) {
                Step::Answer(answer) => {
                    let m = insert(
                        &self.pool,
                        self.thread_id,
                        "assistant",
                        &answer,
                        None,
                        None,
                        &json!([]),
                    )
                    .await?;
                    let _ = tx.send(message_event(&m)).await;
                    return Ok(());
                }
                Step::Tool { name, arguments } => {
                    let read_only = self.tools.get(&name).map(|t| t.read_only());
                    let status = (read_only == Some(false)).then_some("pending");
                    let m = insert(
                        &self.pool,
                        self.thread_id,
                        "tool",
                        "",
                        Some((&name, &Value::Object(arguments.clone()))),
                        status,
                        &json!([]),
                    )
                    .await?;
                    match read_only {
                        Some(true) => {
                            self.run_tool(m.id, &name, &Value::Object(arguments))
                                .await?
                        }
                        Some(false) => {
                            let _ = tx.send(message_event(&m)).await;
                            return Ok(());
                        }
                        None => {
                            update_tool(
                                &self.pool,
                                m.id,
                                "failed",
                                &format!("there is no tool `{name}`"),
                            )
                            .await?
                        }
                    }
                }
            };
            let _ = tx.send(message_event(&message)).await;
        }
        let m = insert(
            &self.pool,
            self.thread_id,
            "assistant",
            "I stopped after too many tool calls. Ask again to continue.",
            None,
            None,
            &json!([]),
        )
        .await?;
        let _ = tx.send(message_event(&m)).await;
        Ok(())
    }

    async fn run_tool(&self, message_id: Uuid, name: &str, args: &Value) -> Result<Message> {
        let Some(tool) = self.tools.get(name) else {
            return update_tool(&self.pool, message_id, "failed", "no such tool").await;
        };
        let empty = Map::new();
        let args = args.as_object().unwrap_or(&empty);
        let (status, text) = match self.tools.call(tool, args, self.credential.clone()).await {
            CallOutcome::Unauthorized => ("failed", "the session ended; sign in again".to_string()),
            CallOutcome::Result { text, is_error } => {
                (if is_error { "failed" } else { "done" }, text)
            }
        };
        update_tool(&self.pool, message_id, status, &text).await
    }
}

fn message_event(m: &Message) -> Event {
    Event::default()
        .event("message")
        .data(serde_json::to_string(m).unwrap_or_default())
}

async fn insert(
    pool: &PgPool,
    thread_id: Uuid,
    role: &str,
    content: &str,
    tool: Option<(&str, &Value)>,
    status: Option<&str>,
    attachments: &Value,
) -> Result<Message> {
    Ok(sqlx::query_as(
        "INSERT INTO chat_messages (thread_id, role, content, tool_name, tool_args, tool_status, attachments)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, role, content, tool_name, tool_args, tool_status, attachments, created_at",
    )
    .bind(thread_id)
    .bind(role)
    .bind(content)
    .bind(tool.map(|t| t.0))
    .bind(tool.map(|t| t.1))
    .bind(status)
    .bind(attachments)
    .fetch_one(pool)
    .await?)
}

async fn update_tool(pool: &PgPool, id: Uuid, status: &str, content: &str) -> Result<Message> {
    Ok(sqlx::query_as(
        "UPDATE chat_messages SET tool_status = $2, content = $3 WHERE id = $1
         RETURNING id, role, content, tool_name, tool_args, tool_status, attachments, created_at",
    )
    .bind(id)
    .bind(status)
    .bind(content)
    .fetch_one(pool)
    .await?)
}

// ---- prompt text ----------------------------------------------------------------------------

fn clip(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_string(),
    }
}

fn system_prompt(tools: &Toolbox) -> String {
    let mut out = String::from(
        "You are the openJam assistant. You help the user improve how AI answer engines show \
         their brand. Use the tools to read real data before you answer; never make data up.\n\n\
         To call a tool, reply with only one JSON object and nothing else:\n\
         {\"tool\": \"<name>\", \"arguments\": {<path and query parameters>, \"body\": {<JSON body>}}}\n\
         You then get the result and can call another tool or answer. Tools marked write change \
         data; the user must approve them first. To answer, reply in plain Markdown text.\n\nTools:\n",
    );
    for tool in tools.tools() {
        let l = tool.listing();
        let summary = l["description"]
            .as_str()
            .unwrap_or("")
            .lines()
            .next()
            .unwrap_or("");
        let required: Vec<&str> = l["inputSchema"]["required"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let params: Vec<String> = l["inputSchema"]["properties"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(k, _)| {
                if required.contains(&k.as_str()) {
                    format!("{k}*")
                } else {
                    k.clone()
                }
            })
            .collect();
        let kind = if tool.read_only() { "read" } else { "write" };
        let _ = writeln!(
            out,
            "- {} ({kind}; {}): {summary}",
            tool.name,
            params.join(", ")
        );
    }
    out
}

/// The thread as text for a plain completion call.
fn transcript(history: &[Message]) -> String {
    let mut out = String::new();
    for m in history {
        match m.role.as_str() {
            "user" => {
                let _ = writeln!(out, "User: {}", m.content);
                for a in m.attachments.as_array().into_iter().flatten() {
                    let name = a["name"].as_str().unwrap_or("file");
                    match a["text"].as_str() {
                        Some(text) => {
                            let _ = writeln!(out, "Attached CSV {name}:\n{}", clip(text, MAX_TEXT));
                        }
                        // shortcut: the completion route sends text only; pass image bytes once it takes images.
                        None => {
                            let _ = writeln!(
                                out,
                                "Attached image {name} (you cannot see images; say so if it matters)."
                            );
                        }
                    }
                }
            }
            "assistant" => {
                let _ = writeln!(out, "Assistant: {}", m.content);
            }
            _ => {
                let name = m.tool_name.as_deref().unwrap_or("");
                let args = m.tool_args.clone().unwrap_or(Value::Null);
                let status = m.tool_status.as_deref().unwrap_or("");
                let _ = writeln!(
                    out,
                    "Tool call {name} {args}\nTool result ({status}): {}",
                    clip(&m.content, MAX_TEXT)
                );
            }
        }
    }
    out.push_str("Assistant:");
    out
}

/// A tool call is one JSON object with a `tool` name; anything else is the answer.
fn parse_step(text: &str) -> Step {
    let text = text.trim();
    let json = text
        .find('{')
        .zip(text.rfind('}'))
        .filter(|(a, b)| a < b)
        .and_then(|(a, b)| serde_json::from_str::<Value>(&text[a..=b]).ok());
    if let Some(Value::Object(mut obj)) = json
        && let Some(Value::String(name)) = obj.remove("tool")
    {
        let arguments = match obj.remove("arguments") {
            Some(Value::Object(a)) => a,
            _ => Map::new(),
        };
        return Step::Tool { name, arguments };
    }
    Step::Answer(text.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_step_finds_a_tool_call_inside_a_fence() {
        let step =
            parse_step("```json\n{\"tool\": \"list_prompts\", \"arguments\": {\"limit\": 5}}\n```");
        let Step::Tool { name, arguments } = step else {
            panic!("{step:?}")
        };
        assert_eq!(name, "list_prompts");
        assert_eq!(arguments["limit"], 5);
    }

    #[test]
    fn parse_step_keeps_text_and_json_without_a_tool_as_the_answer() {
        assert_eq!(parse_step(" Hi there "), Step::Answer("Hi there".into()));
        let text = "Your score is {\"a\": 1}.";
        assert_eq!(parse_step(text), Step::Answer(text.into()));
    }

    #[test]
    fn clip_cuts_on_a_char_boundary() {
        assert_eq!(clip("héllo", 2), "hé…");
        assert_eq!(clip("hé", 2), "hé");
    }
}
