-- Onboarding: a model reads the brand's home page and drafts the profile, competitors, audiences,
-- topics and starter prompts. The user edits the draft in the setup wizard; nothing is applied here.
CREATE TABLE site_drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
    locale text NOT NULL,
    audience text,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
    draft jsonb,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
);
CREATE INDEX site_drafts_project_idx ON site_drafts (project_id, created_at DESC);
