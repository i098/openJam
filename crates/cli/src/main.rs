//! `openjam`: a command line client for the `/v1` API. Reads `OPENJAM_API_URL` and `OPENJAM_API_KEY`.

use clap::{Parser, Subcommand, ValueEnum};
use serde_json::{Value, json};
use std::{io::Read, process::ExitCode};

#[derive(Parser)]
#[command(name = "openjam", about = "Command line client for the openJam API")]
struct Cli {
    /// The API base URL, for example http://localhost:8080.
    #[arg(long, env = "OPENJAM_API_URL")]
    api_url: String,
    /// An openJam API key (`sk_…`).
    #[arg(long, env = "OPENJAM_API_KEY", hide_env_values = true)]
    api_key: String,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// The engine API keys of the workspace.
    #[command(subcommand)]
    Engines(Engines),
}

#[derive(Subcommand)]
enum Engines {
    /// Show each engine and whether it has a key.
    List,
    /// Set the key of an engine. The key is read from stdin, so it stays out of shell history.
    Add { provider: Provider },
    /// Remove the key of an engine.
    Remove { provider: Provider },
}

#[derive(Clone, Copy, ValueEnum)]
enum Provider {
    Openai,
    Claude,
}

impl Provider {
    fn as_str(self) -> &'static str {
        match self {
            Self::Openai => "openai",
            Self::Claude => "claude",
        }
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    let cli = Cli::parse();
    match run(cli).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("openjam: {e}");
            ExitCode::FAILURE
        }
    }
}

async fn run(cli: Cli) -> Result<(), String> {
    let Command::Engines(command) = cli.command;
    let change = match command {
        Engines::List => None,
        Engines::Add { provider } => {
            let mut key = String::new();
            std::io::stdin()
                .read_to_string(&mut key)
                .map_err(|e| format!("cannot read the key from stdin: {e}"))?;
            let key = key.trim();
            if key.is_empty() {
                return Err("no key on stdin".into());
            }
            Some(json!({ "provider": provider.as_str(), "key": key }))
        }
        Engines::Remove { provider } => Some(json!({ "provider": provider.as_str(), "key": null })),
    };
    let url = format!("{}/v1/engines", cli.api_url.trim_end_matches('/'));
    let client = reqwest::Client::new();
    let request = match &change {
        Some(body) => client.put(&url).json(body),
        None => client.get(&url),
    };
    let response = request
        .bearer_auth(&cli.api_key)
        .send()
        .await
        .map_err(|e| format!("cannot reach {url}: {e}"))?;
    let status = response.status();
    let body: Value = response
        .json()
        .await
        .map_err(|e| format!("{status}: the response is not JSON: {e}"))?;
    if !status.is_success() {
        return Err(format!(
            "{status}: {}",
            body["error"].as_str().unwrap_or("request failed")
        ));
    }
    for engine in body["engines"].as_array().into_iter().flatten() {
        let state = match engine["keyAddedAt"].as_str() {
            Some(at) => format!("key set, added {at}"),
            None => "no key".into(),
        };
        println!("{:<8} {state}", engine["provider"].as_str().unwrap_or("?"));
    }
    Ok(())
}
