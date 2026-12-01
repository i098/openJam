pub mod brand;
pub mod engines;
pub mod keys;
pub mod meta;
pub mod projects;
pub mod prompts;
pub mod runs;

use crate::{
    actions, analytics, answers, connect, content, notifications, opportunities, publishing,
    research, site_changes, site_drafts, state::AppState, stream, webhooks,
};
use axum::Router;
use utoipa::openapi::{
    Info, Server,
    security::{HttpAuthScheme, HttpBuilder, SecurityScheme},
};
use utoipa_axum::router::OpenApiRouter;

/// Every `/v1` route, with its contract.
pub fn build() -> (Router<AppState>, utoipa::openapi::OpenApi) {
    let builder: OpenApiRouter<AppState> = OpenApiRouter::new();
    let (router, mut openapi) = builder
        .routes(utoipa_axum::routes!(meta::get_me, meta::update_me))
        .routes(utoipa_axum::routes!(meta::get_usage))
        .routes(utoipa_axum::routes!(meta::set_usage_cap))
        .routes(utoipa_axum::routes!(meta::get_billing))
        .routes(utoipa_axum::routes!(meta::get_credits))
        .routes(utoipa_axum::routes!(meta::get_pricing))
        .routes(utoipa_axum::routes!(
            projects::list_projects,
            projects::create_project
        ))
        .routes(utoipa_axum::routes!(
            projects::get_project,
            projects::update_project,
            projects::archive_project
        ))
        .routes(utoipa_axum::routes!(
            keys::list_api_keys,
            keys::create_api_key
        ))
        .routes(utoipa_axum::routes!(keys::revoke_api_key))
        .routes(utoipa_axum::routes!(
            engines::get_engines,
            engines::put_engines
        ))
        .routes(utoipa_axum::routes!(engines::start_chatgpt_signin))
        .routes(utoipa_axum::routes!(engines::complete_chatgpt_signin))
        .routes(utoipa_axum::routes!(engines::remove_engine_account))
        // M1 tracking: the brand, the prompts and the scans the dashboard reads.
        // One path per `routes!` call: a call adds every method to every path it lists.
        .routes(utoipa_axum::routes!(brand::get_brand, brand::update_brand))
        .routes(utoipa_axum::routes!(
            brand::list_brand_competitors,
            brand::add_brand_competitors,
            brand::pin_competitors,
            brand::unpin_competitors
        ))
        .routes(utoipa_axum::routes!(brand::recalibrate_brand))
        .routes(utoipa_axum::routes!(
            brand::update_brand_competitor,
            brand::remove_brand_competitor
        ))
        .routes(utoipa_axum::routes!(
            prompts::list_prompts,
            prompts::add_prompt,
            prompts::edit_prompts_bulk
        ))
        .routes(utoipa_axum::routes!(prompts::list_prompt_topics))
        .routes(utoipa_axum::routes!(prompts::remove_prompt_topic))
        .routes(utoipa_axum::routes!(
            prompts::suggest_prompts,
            prompts::get_prompt_suggestion,
            prompts::cancel_prompt_suggestion
        ))
        .routes(utoipa_axum::routes!(prompts::replace_prompt))
        .routes(utoipa_axum::routes!(prompts::add_prompts_bulk))
        .routes(utoipa_axum::routes!(prompts::get_prompt_cap))
        .routes(utoipa_axum::routes!(
            prompts::get_prompt,
            prompts::edit_prompt,
            prompts::remove_prompt
        ))
        .routes(utoipa_axum::routes!(prompts::pause_prompt))
        .routes(utoipa_axum::routes!(
            runs::create_visibility_run,
            runs::list_visibility_runs
        ))
        .routes(utoipa_axum::routes!(runs::get_visibility_run))
        .routes(utoipa_axum::routes!(analytics::get_analytics_overview))
        .routes(utoipa_axum::routes!(analytics::list_prompt_analytics))
        .routes(utoipa_axum::routes!(analytics::list_analytics_metrics))
        .routes(utoipa_axum::routes!(analytics::list_keywords))
        .routes(utoipa_axum::routes!(answers::list_answers))
        .routes(utoipa_axum::routes!(answers::list_prompt_answers))
        // M6 agent surface.
        .routes(utoipa_axum::routes!(connect::start_agent_connect))
        .routes(utoipa_axum::routes!(connect::get_agent_connect))
        .routes(utoipa_axum::routes!(
            webhooks::list_webhooks,
            webhooks::create_webhook
        ))
        .routes(utoipa_axum::routes!(
            webhooks::update_webhook,
            webhooks::delete_webhook
        ))
        .routes(utoipa_axum::routes!(notifications::list_notification_rules))
        .routes(utoipa_axum::routes!(
            notifications::update_notification_rule,
            notifications::delete_notification_rule
        ))
        .routes(utoipa_axum::routes!(notifications::list_notifications))
        .routes(utoipa_axum::routes!(notifications::mark_notifications_read))
        .routes(utoipa_axum::routes!(stream::stream_events))
        // M5 content and publishing.
        .routes(utoipa_axum::routes!(content::create_content))
        .routes(utoipa_axum::routes!(content::list_content))
        .routes(utoipa_axum::routes!(content::get_content))
        .routes(utoipa_axum::routes!(content::discard_content))
        .routes(utoipa_axum::routes!(content::restore_content))
        .routes(utoipa_axum::routes!(content::regenerate_content))
        .routes(utoipa_axum::routes!(content::request_content_edit))
        .routes(utoipa_axum::routes!(content::export_content_markdown))
        .routes(utoipa_axum::routes!(content::list_content_revisions))
        .routes(utoipa_axum::routes!(content::add_content_revision))
        .routes(utoipa_axum::routes!(content::get_content_revision))
        .routes(utoipa_axum::routes!(publishing::list_content_destinations))
        .routes(utoipa_axum::routes!(publishing::publish_content))
        .routes(utoipa_axum::routes!(publishing::cancel_content_publishing))
        .routes(utoipa_axum::routes!(publishing::list_content_deliveries))
        .routes(utoipa_axum::routes!(publishing::list_content_publications))
        .routes(utoipa_axum::routes!(publishing::mark_content_published))
        .routes(utoipa_axum::routes!(publishing::list_destinations))
        .routes(utoipa_axum::routes!(publishing::create_destination))
        .routes(utoipa_axum::routes!(publishing::update_destination))
        .routes(utoipa_axum::routes!(publishing::remove_destination))
        .routes(utoipa_axum::routes!(
            publishing::configure_destination_github
        ))
        // M4 research and actions.
        .routes(utoipa_axum::routes!(research::get_research))
        .routes(utoipa_axum::routes!(research::get_research_report))
        .routes(utoipa_axum::routes!(research::create_research_request))
        .routes(utoipa_axum::routes!(opportunities::list_opportunities))
        .routes(utoipa_axum::routes!(opportunities::create_plan_batch))
        .routes(utoipa_axum::routes!(opportunities::get_opportunity))
        .routes(utoipa_axum::routes!(opportunities::dismiss_opportunity))
        .routes(utoipa_axum::routes!(opportunities::restore_opportunity))
        .routes(utoipa_axum::routes!(
            opportunities::request_opportunity_plan
        ))
        .routes(utoipa_axum::routes!(opportunities::get_opportunity_brief))
        .routes(utoipa_axum::routes!(opportunities::claim_opportunity))
        .routes(utoipa_axum::routes!(
            opportunities::release_opportunity_claim
        ))
        .routes(utoipa_axum::routes!(
            opportunities::report_opportunity_agent_failure
        ))
        .routes(utoipa_axum::routes!(actions::list_actions))
        .routes(utoipa_axum::routes!(actions::get_action))
        .routes(utoipa_axum::routes!(actions::start_action))
        .routes(utoipa_axum::routes!(actions::report_action_sent))
        .routes(utoipa_axum::routes!(actions::dismiss_action))
        .routes(utoipa_axum::routes!(actions::restore_action))
        .routes(utoipa_axum::routes!(actions::complete_action))
        .routes(utoipa_axum::routes!(actions::complete_action_with_token))
        .routes(utoipa_axum::routes!(actions::check_action_again))
        .routes(utoipa_axum::routes!(actions::create_action_execution))
        // Onboarding v2: the site draft the setup wizard polls.
        .routes(utoipa_axum::routes!(site_drafts::create_site_draft))
        .routes(utoipa_axum::routes!(site_drafts::get_site_draft))
        .routes(utoipa_axum::routes!(
            site_changes::get_site_change,
            site_changes::discard_site_change
        ))
        .routes(utoipa_axum::routes!(
            site_changes::create_site_change_pull_request
        ))
        .split_for_parts();

    openapi.info = Info::new("openJam API", env!("CARGO_PKG_VERSION"));
    openapi.info.description = Some("The `/v1` contract.".into());
    openapi.servers = Some(vec![Server::new("/")]);
    openapi.components.as_mut().unwrap().add_security_scheme(
        "bearerAuth",
        SecurityScheme::Http(
            HttpBuilder::new()
                .scheme(HttpAuthScheme::Bearer)
                .bearer_format("sk")
                .build(),
        ),
    );
    (router, openapi)
}
