use crate::chat::ChatModel;
use openjam_core::config::Config;
use openjam_engines::pool::Pool;
use openjam_publish::github::App;
use sqlx::PgPool;
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub config: Arc<Config>,
    /// The GitHub App of this install. `None`: publishing to GitHub is off.
    pub github: Option<Arc<App>>,
    /// The chat's model. `None`: the engine secrets did not open, so chat is off.
    pub chat: Option<Arc<dyn ChatModel>>,
    /// The engine accounts. `None`: the engine secrets did not open.
    pub engines: Option<Pool>,
}
