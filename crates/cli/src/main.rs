//! `openjam`: a command line client for the `/v1` API.
//!
//! Every command maps to one API operation in [`OPS`]. Credentials come from
//! `OPENJAM_API_KEY`, else from the config file that `auth login`, `auth signup` and
//! `auth use-key` write. Secrets are read from stdin or the environment, never from argv.

use clap::{Arg, ArgAction, ArgMatches, Command};
use serde_json::{Map, Value, json};
use std::{io::Read, io::Write, path::PathBuf, process::ExitCode};

/// One API operation: group, command, method, path, help, and how the body is built.
struct Op {
    group: &'static str,
    name: &'static str,
    method: &'static str,
    path: &'static str,
    about: &'static str,
    body: Body,
}

#[derive(Clone, Copy)]
enum Body {
    /// No body.
    None,
    /// The body is `--data <json>` (or `--data -` for stdin).
    Data,
    /// The body is this fixed JSON.
    Fixed(&'static str),
    /// A positional argument goes into this field; `--data` adds the other fields.
    Field(&'static str),
}

use Body::{Data, Field, Fixed, None as NoBody};

const fn op(
    group: &'static str,
    name: &'static str,
    method: &'static str,
    path: &'static str,
    about: &'static str,
    body: Body,
) -> Op {
    Op {
        group,
        name,
        method,
        path,
        about,
        body,
    }
}

#[rustfmt::skip]
const OPS: &[Op] = &[
    op("account", "me", "GET", "/v1/me", "Show the current user and workspace", NoBody),
    op("account", "update", "PATCH", "/v1/me", "Change the current user", Data),
    op("account", "billing", "GET", "/v1/billing", "Show the billing state", NoBody),
    op("account", "credits", "GET", "/v1/credits", "Show the credit balance", NoBody),
    op("account", "usage", "GET", "/v1/usage", "Show the usage", NoBody),
    op("account", "usage-cap", "PUT", "/v1/usage/cap", "Set the usage cap", Data),
    op("account", "pricing", "GET", "/v1/pricing", "Show the pricing", NoBody),
    op("keys", "list", "GET", "/v1/api-keys", "List the API keys", NoBody),
    op("keys", "create", "POST", "/v1/api-keys", "Create an API key", Field("name")),
    op("keys", "revoke", "DELETE", "/v1/api-keys/{keyId}", "Revoke an API key", NoBody),
    op("projects", "list", "GET", "/v1/projects", "List the projects", NoBody),
    op("projects", "create", "POST", "/v1/projects", "Create a project", Data),
    op("projects", "get", "GET", "/v1/projects/{projectId}", "Show a project", NoBody),
    op("projects", "update", "PATCH", "/v1/projects/{projectId}", "Change a project", Data),
    op("projects", "delete", "DELETE", "/v1/projects/{projectId}", "Delete a project", NoBody),
    op("brand", "get", "GET", "/v1/brand", "Show the brand", NoBody),
    op("brand", "update", "PATCH", "/v1/brand", "Change the brand", Data),
    op("brand", "recalibrate", "POST", "/v1/brand/recalibrations", "Recalibrate the brand", Data),
    op("competitors", "list", "GET", "/v1/brand/competitors", "List the competitors", NoBody),
    op("competitors", "add", "POST", "/v1/brand/competitors", "Add a competitor", Data),
    op("competitors", "replace", "PUT", "/v1/brand/competitors", "Replace all competitors", Data),
    op("competitors", "clear", "DELETE", "/v1/brand/competitors", "Remove competitors", Data),
    op("competitors", "update", "PATCH", "/v1/brand/competitors/{name}", "Change a competitor", Data),
    op("competitors", "remove", "DELETE", "/v1/brand/competitors/{name}", "Remove a competitor", NoBody),
    op("prompts", "list", "GET", "/v1/prompts", "List the prompts", NoBody),
    op("prompts", "add", "POST", "/v1/prompts", "Add a prompt", Field("text")),
    op("prompts", "replace", "PUT", "/v1/prompts", "Replace all prompts", Data),
    op("prompts", "bulk", "POST", "/v1/prompts/bulk", "Add prompts in bulk", Data),
    op("prompts", "cap", "GET", "/v1/prompts/cap", "Show the prompt cap", NoBody),
    op("prompts", "get", "GET", "/v1/prompts/{promptId}", "Show a prompt", NoBody),
    op("prompts", "update", "PATCH", "/v1/prompts/{promptId}", "Change a prompt", Data),
    op("prompts", "delete", "DELETE", "/v1/prompts/{promptId}", "Delete a prompt", NoBody),
    op("prompts", "answers", "GET", "/v1/prompts/{promptId}/answers", "List the answers of a prompt", NoBody),
    op("prompts", "pause", "POST", "/v1/prompts/{promptId}/pause", "Pause or resume a prompt", Data),
    op("prompts", "replace-one", "POST", "/v1/prompts/{promptId}/replacements", "Replace a prompt", Data),
    op("prompts", "suggestions", "GET", "/v1/prompts/suggestions", "List prompt suggestions", NoBody),
    op("prompts", "suggest", "POST", "/v1/prompts/suggestions", "Generate prompt suggestions", Data),
    op("prompts", "dismiss-suggestions", "DELETE", "/v1/prompts/suggestions", "Dismiss prompt suggestions", Data),
    op("prompts", "topics", "GET", "/v1/prompts/topics", "List the prompt topics", NoBody),
    op("prompts", "delete-topic", "DELETE", "/v1/prompts/topics/{topic}", "Delete a topic", NoBody),
    op("prompts", "keywords", "GET", "/v1/keywords", "List the keywords", NoBody),
    op("scans", "list", "GET", "/v1/visibility-runs", "List the visibility scans", NoBody),
    op("scans", "start", "POST", "/v1/visibility-runs", "Start a visibility scan", Data),
    op("scans", "get", "GET", "/v1/visibility-runs/{runId}", "Show a scan", NoBody),
    op("answers", "list", "GET", "/v1/answers", "List the engine answers", NoBody),
    op("analytics", "overview", "GET", "/v1/analytics/overview", "Show the overview", NoBody),
    op("analytics", "metrics", "GET", "/v1/analytics/metrics", "Show the metrics", NoBody),
    op("analytics", "prompts", "GET", "/v1/analytics/prompts", "Show the metrics per prompt", NoBody),
    op("research", "get", "GET", "/v1/research", "Show the research", NoBody),
    op("research", "report", "GET", "/v1/research/report", "Show the research report", NoBody),
    op("research", "request", "POST", "/v1/research-requests", "Request new research", Data),
    op("opportunities", "list", "GET", "/v1/opportunities", "List the opportunities", NoBody),
    op("opportunities", "get", "GET", "/v1/opportunities/{opportunityId}", "Show an opportunity", NoBody),
    op("opportunities", "brief", "GET", "/v1/opportunities/{opportunityId}/brief", "Show the brief", NoBody),
    op("opportunities", "claim", "POST", "/v1/opportunities/{opportunityId}/claims", "Claim an opportunity", Data),
    op("opportunities", "release", "DELETE", "/v1/opportunities/{opportunityId}/claims/current", "Release the claim", NoBody),
    op("opportunities", "dismiss", "POST", "/v1/opportunities/{opportunityId}/dismissal", "Dismiss an opportunity", Data),
    op("opportunities", "undismiss", "DELETE", "/v1/opportunities/{opportunityId}/dismissal", "Restore an opportunity", NoBody),
    op("opportunities", "plan", "POST", "/v1/opportunities/{opportunityId}/plan-requests", "Request a plan", Data),
    op("opportunities", "agent-failure", "POST", "/v1/opportunities/{opportunityId}/agent-failures", "Report an agent failure", Data),
    op("opportunities", "plan-batch", "POST", "/v1/plan-batches", "Plan many opportunities", Data),
    op("actions", "list", "GET", "/v1/actions", "List the actions", NoBody),
    op("actions", "get", "GET", "/v1/actions/{actionId}", "Show an action", NoBody),
    op("actions", "start", "POST", "/v1/actions/{actionId}/start", "Start an action", Data),
    op("actions", "check", "POST", "/v1/actions/{actionId}/checks", "Check an action", Data),
    op("actions", "complete", "POST", "/v1/actions/{actionId}/completion", "Complete an action", Data),
    op("actions", "dismiss", "POST", "/v1/actions/{actionId}/dismissal", "Dismiss an action", Data),
    op("actions", "undismiss", "DELETE", "/v1/actions/{actionId}/dismissal", "Restore an action", NoBody),
    op("actions", "execute", "POST", "/v1/actions/{actionId}/executions", "Execute an action", Data),
    op("actions", "sent", "POST", "/v1/actions/{actionId}/sent", "Mark an action sent", Data),
    op("actions", "complete-token", "POST", "/v1/action-completions/{token}", "Complete an action by token", Data),
    op("content", "list", "GET", "/v1/content", "List the content", NoBody),
    op("content", "create", "POST", "/v1/content", "Create content", Data),
    op("content", "get", "GET", "/v1/content/{contentId}", "Show content", NoBody),
    op("content", "delete", "DELETE", "/v1/content/{contentId}", "Delete content", NoBody),
    op("content", "markdown", "GET", "/v1/content/{contentId}/markdown", "Export content as Markdown", NoBody),
    op("content", "edit", "POST", "/v1/content/{contentId}/edit-requests", "Ask for an edit", Data),
    op("content", "regenerate", "POST", "/v1/content/{contentId}/regenerations", "Regenerate content", Data),
    op("content", "restore", "POST", "/v1/content/{contentId}/restorations", "Restore a revision", Data),
    op("content", "revisions", "GET", "/v1/content/{contentId}/revisions", "List the revisions", NoBody),
    op("content", "revise", "POST", "/v1/content/{contentId}/revisions", "Save a revision", Data),
    op("content", "revision", "GET", "/v1/content/{contentId}/revisions/{revisionId}", "Show a revision", NoBody),
    op("content", "deliveries", "GET", "/v1/content/{contentId}/deliveries", "List the deliveries", NoBody),
    op("content", "destinations", "GET", "/v1/content/{contentId}/destinations", "List the destinations of content", NoBody),
    op("content", "attach", "PUT", "/v1/content/{contentId}/destinations/{destinationId}", "Attach a destination", Data),
    op("content", "detach", "DELETE", "/v1/content/{contentId}/destinations/{destinationId}", "Detach a destination", NoBody),
    op("content", "publications", "GET", "/v1/content/{contentId}/publications", "List the publications", NoBody),
    op("content", "publish", "POST", "/v1/content/{contentId}/publications", "Publish content", Data),
    op("destinations", "list", "GET", "/v1/destinations", "List the destinations", NoBody),
    op("destinations", "create", "POST", "/v1/destinations", "Create a destination (use --data - for tokens)", Data),
    op("destinations", "update", "PATCH", "/v1/destinations/{destinationId}", "Change a destination", Data),
    op("destinations", "delete", "DELETE", "/v1/destinations/{destinationId}", "Delete a destination", NoBody),
    op("destinations", "github", "PUT", "/v1/destinations/{destinationId}/github", "Set the GitHub settings", Data),
    op("site", "draft", "POST", "/v1/site-drafts", "Draft a site change", Data),
    op("site", "get-draft", "GET", "/v1/site-drafts/{draftId}", "Show a site draft", NoBody),
    op("site", "get-change", "GET", "/v1/site-changes/{changeId}", "Show a site change", NoBody),
    op("site", "delete-change", "DELETE", "/v1/site-changes/{changeId}", "Delete a site change", NoBody),
    op("site", "pull-request", "POST", "/v1/site-changes/{changeId}/pull-requests", "Open a pull request", Data),
    op("notifications", "list", "GET", "/v1/notifications", "List the notifications", NoBody),
    op("notifications", "read", "POST", "/v1/notifications/read", "Mark notifications read", Data),
    op("rules", "list", "GET", "/v1/notification-rules", "List the notification rules", NoBody),
    op("rules", "set", "PATCH", "/v1/notification-rules/{category}", "Change a rule", Data),
    op("rules", "reset", "DELETE", "/v1/notification-rules/{category}", "Reset a rule", NoBody),
    op("webhooks", "list", "GET", "/v1/webhooks", "List the webhooks", NoBody),
    op("webhooks", "create", "POST", "/v1/webhooks", "Create a webhook", Data),
    op("webhooks", "update", "PATCH", "/v1/webhooks/{webhookId}", "Change a webhook", Data),
    op("webhooks", "delete", "DELETE", "/v1/webhooks/{webhookId}", "Delete a webhook", NoBody),
    op("chat", "models", "GET", "/v1/chat/models", "List the chat models", NoBody),
    op("chat", "threads", "GET", "/v1/chat/threads", "List the threads", NoBody),
    op("chat", "new", "POST", "/v1/chat/threads", "Start a thread", Data),
    op("chat", "show", "GET", "/v1/chat/threads/{id}", "Show a thread", NoBody),
    op("chat", "delete", "DELETE", "/v1/chat/threads/{id}", "Delete a thread", NoBody),
    op("chat", "send", "POST", "/v1/chat/threads/{id}/messages", "Send a message and stream the reply", Field("content")),
    op("chat", "approve", "POST", "/v1/chat/threads/{id}/tool-calls/{messageId}", "Approve a tool call", Fixed(r#"{"approve":true}"#)),
    op("chat", "reject", "POST", "/v1/chat/threads/{id}/tool-calls/{messageId}", "Reject a tool call", Fixed(r#"{"approve":false}"#)),
    op("connect", "start", "POST", "/v1/agent-connect", "Start an agent connection", Data),
    op("connect", "poll", "GET", "/v1/agent-connect/{pollToken}", "Poll an agent connection", NoBody),
    op("events", "stream", "GET", "/v1/events/stream", "Stream the workspace events", NoBody),
    op("engines", "list", "GET", "/v1/engines", "Show each engine and whether it has a key", NoBody),
    op("engines", "remove", "PUT", "/v1/engines", "Remove the key of an engine", Field("provider")),
];

const GROUPS: &[(&str, &str)] = &[
    ("account", "The user, billing, credits and usage"),
    ("keys", "API keys"),
    ("projects", "Projects"),
    ("brand", "The brand"),
    ("competitors", "Competitors of the brand"),
    ("prompts", "Tracked prompts, topics and keywords"),
    ("scans", "Visibility scans"),
    ("answers", "Engine answers"),
    ("analytics", "Analytics"),
    ("research", "Research"),
    ("opportunities", "Opportunities"),
    ("actions", "Actions"),
    ("content", "Content, revisions and publishing"),
    ("destinations", "Publishing destinations"),
    ("site", "Site drafts and changes"),
    ("notifications", "Notifications"),
    ("rules", "Notification rules"),
    ("webhooks", "Webhooks"),
    ("chat", "The chat assistant"),
    ("connect", "Agent connections"),
    ("events", "Workspace events"),
    ("engines", "Engine API keys"),
];

/// The `{param}` names in a path template, in order.
fn params(path: &str) -> impl Iterator<Item = &str> {
    path.split('/')
        .filter_map(|s| s.strip_prefix('{')?.strip_suffix('}'))
}

/// `k=v` into its parts.
fn parse_query(s: &str) -> Result<(String, String), String> {
    match s.split_once('=') {
        Some((k, v)) if !k.is_empty() => Ok((k.into(), v.into())),
        _ => Err(format!("`{s}` is not key=value")),
    }
}

fn cli() -> Command {
    let mut root = Command::new("openjam")
        .about("Command line client for the openJam API")
        .subcommand_required(true)
        .arg(Arg::new("api-url").long("api-url").global(true).env("OPENJAM_API_URL")
            .help("The API base URL, for example http://localhost:8080"))
        .arg(Arg::new("json").long("json").global(true).action(ArgAction::SetTrue)
            .help("Print the raw JSON response"))
        .subcommand(
            Command::new("auth").about("Sign up, log in and store credentials").subcommand_required(true)
                .subcommand(Command::new("signup").about("Create an account; the password is read from stdin or OPENJAM_PASSWORD")
                    .arg(Arg::new("email").required(true)).arg(Arg::new("name").long("name")))
                .subcommand(Command::new("login").about("Log in; the password is read from stdin or OPENJAM_PASSWORD")
                    .arg(Arg::new("email").required(true)))
                .subcommand(Command::new("use-key").about("Store an API key read from stdin"))
                .subcommand(Command::new("logout").about("End the session and forget the credentials"))
                .subcommand(Command::new("whoami").about("Show the signed-in user")),
        );
    for (group, about) in GROUPS {
        let mut g = Command::new(*group).about(*about).subcommand_required(true);
        for o in OPS.iter().filter(|o| o.group == *group) {
            let mut c = Command::new(o.name).about(o.about);
            for p in params(o.path) {
                c = c.arg(Arg::new(p.to_string()).required(true));
            }
            if let Field(f) = o.body {
                c = c.arg(Arg::new(f).required(true));
            }
            if matches!(o.body, Data | Field(_)) {
                c = c.arg(
                    Arg::new("data")
                        .long("data")
                        .short('d')
                        .help("JSON request body; `-` reads it from stdin"),
                );
            }
            c = c.arg(
                Arg::new("query")
                    .long("query")
                    .short('q')
                    .action(ArgAction::Append)
                    .value_parser(parse_query)
                    .help("A query parameter as key=value, repeatable"),
            );
            g = g.subcommand(c);
        }
        if *group == "engines" {
            g = g.subcommand(
                Command::new("add")
                    .about("Set the key of an engine, read from stdin")
                    .arg(
                        Arg::new("provider")
                            .required(true)
                            .value_parser(["openai", "claude"]),
                    ),
            );
        }
        root = root.subcommand(g);
    }
    root
}

#[derive(serde::Serialize, serde::Deserialize, Default)]
struct Config {
    #[serde(skip_serializing_if = "Option::is_none")]
    api_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    api_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    session: Option<String>,
}

fn config_path() -> Result<PathBuf, String> {
    if let Ok(p) = std::env::var("OPENJAM_CONFIG") {
        return Ok(p.into());
    }
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .ok_or("set HOME or OPENJAM_CONFIG")?;
    Ok(base.join("openjam/config.json"))
}

fn load_config() -> Config {
    config_path()
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_config(c: &Config) -> Result<(), String> {
    let path = config_path()?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    }
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
    let mut f = opts
        .open(&path)
        .map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    f.write_all(
        serde_json::to_string_pretty(c)
            .unwrap_or_default()
            .as_bytes(),
    )
    .map_err(|e| format!("cannot write {}: {e}", path.display()))
}

fn stdin_secret(what: &str) -> Result<String, String> {
    let mut s = String::new();
    std::io::stdin()
        .read_to_string(&mut s)
        .map_err(|e| format!("cannot read the {what} from stdin: {e}"))?;
    let s = s.trim().to_string();
    if s.is_empty() {
        Err(format!("no {what} on stdin"))
    } else {
        Ok(s)
    }
}

struct Client {
    base: String,
    http: reqwest::Client,
    config: Config,
    json: bool,
}

impl Client {
    async fn send(
        &self,
        method: &str,
        path: &str,
        query: &[(String, String)],
        body: Option<&Value>,
    ) -> Result<reqwest::Response, String> {
        let url = format!("{}{path}", self.base);
        let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
        let mut req = self.http.request(method, &url).query(query);
        if let Some(b) = body {
            req = req.json(b);
        }
        if let Ok(key) = std::env::var("OPENJAM_API_KEY") {
            req = req.bearer_auth(key);
        } else if let Some(key) = &self.config.api_key {
            req = req.bearer_auth(key);
        } else if let Some(s) = &self.config.session {
            req = req.header(reqwest::header::COOKIE, format!("openjam_session={s}"));
        }
        let res = req
            .send()
            .await
            .map_err(|e| format!("cannot reach {url}: {e}"))?;
        let status = res.status();
        if status.is_success() {
            return Ok(res);
        }
        let text = res.text().await.unwrap_or_default();
        let msg = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v["error"].as_str().map(String::from))
            .unwrap_or(text);
        Err(format!("{status}: {msg}"))
    }

    /// Print a response: streams as they arrive, JSON as a table or raw, other text as is.
    async fn print(&self, mut res: reqwest::Response) -> Result<(), String> {
        let kind = res
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let mut out = std::io::stdout();
        if kind.starts_with("text/event-stream") {
            while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
                out.write_all(&chunk)
                    .and_then(|()| out.flush())
                    .map_err(|e| e.to_string())?;
            }
            return Ok(());
        }
        let text = res.text().await.map_err(|e| e.to_string())?;
        match serde_json::from_str::<Value>(&text) {
            Ok(v) if !self.json => print!("{}", render(&v)),
            Ok(v) => println!("{}", serde_json::to_string_pretty(&v).unwrap_or(text)),
            Err(_) if text.is_empty() => {}
            Err(_) => println!("{text}"),
        }
        Ok(())
    }
}

fn cell(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "-".into(),
        Value::Array(a) => format!("[{}]", a.len()),
        Value::Object(_) => "{…}".into(),
        v => v.to_string(),
    }
}

/// A human view: the first list of objects as a table, else `key: value` lines.
fn render(v: &Value) -> String {
    let rows = match v {
        Value::Array(a) => Some(a),
        Value::Object(m) => m
            .values()
            .find_map(|x| x.as_array().filter(|a| a.iter().any(Value::is_object))),
        _ => None,
    };
    let Some(rows) = rows else {
        return match v {
            Value::Object(m) => m
                .iter()
                .map(|(k, x)| format!("{k}: {}\n", cell(x)))
                .collect(),
            v => format!("{}\n", cell(v)),
        };
    };
    let mut cols: Vec<&String> = Vec::new();
    for r in rows.iter().filter_map(Value::as_object) {
        for (k, x) in r {
            if !matches!(x, Value::Object(_) | Value::Array(_)) && !cols.contains(&k) {
                cols.push(k);
            }
        }
    }
    let table: Vec<Vec<String>> = std::iter::once(cols.iter().map(|c| c.to_string()).collect())
        .chain(
            rows.iter()
                .map(|r| cols.iter().map(|c| cell(&r[c.as_str()])).collect()),
        )
        .collect();
    let widths: Vec<usize> = (0..cols.len())
        .map(|i| {
            table
                .iter()
                .map(|r| r[i].chars().count())
                .max()
                .unwrap_or(0)
        })
        .collect();
    table
        .iter()
        .map(|r| {
            let line: Vec<String> = r
                .iter()
                .zip(&widths)
                .map(|(c, w)| format!("{c:<w$}"))
                .collect();
            format!("{}\n", line.join("  ").trim_end())
        })
        .collect()
}

/// The request body of an operation from its arguments.
fn body_of(o: &Op, m: &ArgMatches) -> Result<Option<Value>, String> {
    let data = match m.try_get_one::<String>("data").ok().flatten() {
        Some(d) if d == "-" => Some(stdin_secret("JSON body")?),
        Some(d) => Some(d.clone()),
        None => None,
    };
    let data = data
        .map(|d| serde_json::from_str::<Value>(&d).map_err(|e| format!("--data is not JSON: {e}")))
        .transpose()?;
    Ok(match o.body {
        NoBody => None,
        Fixed(s) => Some(serde_json::from_str(s).map_err(|e| e.to_string())?),
        Data => Some(data.unwrap_or_else(|| json!({}))),
        Field(f) => {
            let mut obj = match data {
                Some(Value::Object(o)) => o,
                Some(_) => return Err("--data must be a JSON object".into()),
                None => Map::new(),
            };
            obj.insert(f.into(), m.get_one::<String>(f).cloned().into());
            if o.group == "engines" {
                obj.insert("key".into(), Value::Null);
            }
            Some(obj.into())
        }
    })
}

async fn run(m: ArgMatches) -> Result<(), String> {
    let config = load_config();
    let base = m
        .get_one::<String>("api-url")
        .cloned()
        .or(config.api_url.clone())
        .ok_or("set --api-url or OPENJAM_API_URL")?;
    let client = Client {
        base: base.trim_end_matches('/').to_string(),
        http: reqwest::Client::new(),
        json: m.get_flag("json"),
        config,
    };
    let (group, gm) = m.subcommand().ok_or("no command")?;
    let (name, cm) = gm.subcommand().ok_or("no command")?;
    if group == "auth" {
        return auth(client, name, cm).await;
    }
    if (group, name) == ("engines", "add") {
        let provider = cm
            .get_one::<String>("provider")
            .cloned()
            .unwrap_or_default();
        let body = json!({ "provider": provider, "key": stdin_secret("key")? });
        let res = client.send("PUT", "/v1/engines", &[], Some(&body)).await?;
        return client.print(res).await;
    }
    let o = OPS
        .iter()
        .find(|o| o.group == group && o.name == name)
        .ok_or("unknown command")?;
    let mut path = o.path.to_string();
    for p in params(o.path) {
        let v = cm
            .get_one::<String>(p)
            .ok_or_else(|| format!("missing {p}"))?;
        let v = utf8_percent(v);
        path = path.replace(&format!("{{{p}}}"), &v);
    }
    let query: Vec<(String, String)> = cm
        .get_many::<(String, String)>("query")
        .into_iter()
        .flatten()
        .cloned()
        .collect();
    let body = body_of(o, cm)?;
    let res = client.send(o.method, &path, &query, body.as_ref()).await?;
    client.print(res).await
}

/// Percent-encode a path segment.
fn utf8_percent(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            b => format!("%{b:02X}"),
        })
        .collect()
}

async fn auth(mut client: Client, name: &str, m: &ArgMatches) -> Result<(), String> {
    match name {
        "signup" | "login" => {
            let password = match std::env::var("OPENJAM_PASSWORD") {
                Ok(p) => p,
                Err(_) => stdin_secret("password")?,
            };
            let mut body = json!({ "email": m.get_one::<String>("email"), "password": password });
            if let Some(n) = m.try_get_one::<String>("name").ok().flatten() {
                body["name"] = n.clone().into();
            }
            client.config.api_key = None;
            client.config.session = None;
            let res = client
                .send("POST", &format!("/auth/{name}"), &[], Some(&body))
                .await?;
            let session = res
                .headers()
                .get_all(reqwest::header::SET_COOKIE)
                .iter()
                .filter_map(|v| v.to_str().ok())
                .find_map(|c| {
                    c.strip_prefix("openjam_session=")?
                        .split(';')
                        .next()
                        .map(String::from)
                })
                .ok_or("the API sent no session cookie")?;
            client.config.session = Some(session);
            client.config.api_url = Some(client.base.clone());
            save_config(&client.config)?;
            client.print(res).await
        }
        "use-key" => {
            client.config.api_key = Some(stdin_secret("key")?);
            client.config.session = None;
            client.config.api_url = Some(client.base.clone());
            save_config(&client.config)
        }
        "logout" => {
            if client.config.session.is_some() {
                client.send("POST", "/auth/logout", &[], None).await?;
            }
            save_config(&Config {
                api_url: client.config.api_url,
                ..Config::default()
            })
        }
        _ => {
            let res = client.send("GET", "/auth/me", &[], None).await?;
            client.print(res).await
        }
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    match run(cli().get_matches()).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("openjam: {e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_op_parses_and_names_are_unique() {
        cli().debug_assert();
        let mut seen = std::collections::HashSet::new();
        for o in OPS {
            assert!(
                seen.insert((o.group, o.name)),
                "duplicate {} {}",
                o.group,
                o.name
            );
            assert!(
                GROUPS.iter().any(|(g, _)| *g == o.group),
                "no group {}",
                o.group
            );
        }
    }

    #[test]
    fn path_params_become_required_positionals() {
        let m = cli()
            .try_get_matches_from(["openjam", "content", "revision", "c1", "r1"])
            .unwrap();
        let (_, g) = m.subcommand().unwrap();
        let (_, c) = g.subcommand().unwrap();
        assert_eq!(c.get_one::<String>("revisionId").unwrap(), "r1");
        assert!(
            cli()
                .try_get_matches_from(["openjam", "content", "revision", "c1"])
                .is_err()
        );
    }

    #[test]
    fn query_needs_key_value() {
        assert!(
            cli()
                .try_get_matches_from(["openjam", "answers", "list", "-q", "noequals"])
                .is_err()
        );
        assert!(
            cli()
                .try_get_matches_from(["openjam", "answers", "list", "-q", "=v"])
                .is_err()
        );
        assert!(
            cli()
                .try_get_matches_from(["openjam", "answers", "list", "-q", "a=b=c"])
                .is_ok()
        );
    }

    #[test]
    fn field_body_merges_data_and_fixed_body_is_fixed() {
        let m = cli()
            .try_get_matches_from([
                "openjam",
                "chat",
                "send",
                "t",
                "hi",
                "-d",
                r#"{"model":"claude"}"#,
            ])
            .unwrap();
        let o = OPS.iter().find(|o| o.name == "send").unwrap();
        let c = m.subcommand().unwrap().1.subcommand().unwrap().1;
        assert_eq!(
            body_of(o, c).unwrap().unwrap(),
            json!({"content":"hi","model":"claude"})
        );
        let m = cli()
            .try_get_matches_from(["openjam", "chat", "send", "t", "hi", "-d", "[1]"])
            .unwrap();
        let c = m.subcommand().unwrap().1.subcommand().unwrap().1;
        assert!(body_of(o, c).is_err());
        assert!(
            cli()
                .try_get_matches_from(["openjam", "chat", "approve", "t", "m", "-d", "{}"])
                .is_err()
        );
    }

    #[test]
    fn secrets_have_no_argv_flag() {
        assert!(
            cli()
                .try_get_matches_from(["openjam", "auth", "login", "a@b", "--password", "x"])
                .is_err()
        );
        assert!(
            cli()
                .try_get_matches_from(["openjam", "engines", "add", "openai", "sk-x"])
                .is_err()
        );
    }

    #[test]
    fn render_tables_the_first_list() {
        let v = json!({"items":[{"id":"a","n":1,"x":{}},{"id":"bb","n":null}]});
        assert_eq!(render(&v), "id  n\na   1\nbb  -\n");
        assert_eq!(render(&json!({"k":"v"})), "k: v\n");
    }

    #[test]
    fn path_segments_are_encoded() {
        assert_eq!(utf8_percent("Acme Co/x"), "Acme%20Co%2Fx");
    }
}
