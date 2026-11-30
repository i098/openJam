-- Chat: threads of one user in one workspace, and their messages. A `tool` message is one tool
-- call: its name, arguments, state and, once it ran, the result in `content`.
-- 0004 made placeholder `chat_runs` and `chat_messages` tables that no code ever wrote; replace them.
DROP TABLE chat_messages;
DROP TABLE chat_runs;

CREATE TABLE chat_threads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    title text,
    -- `auto`, or the provider the user picked.
    model text NOT NULL DEFAULT 'auto',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_threads_user_idx ON chat_threads (workspace_id, user_id, updated_at DESC);

CREATE TABLE chat_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id uuid NOT NULL REFERENCES chat_threads ON DELETE CASCADE,
    seq bigserial,
    role text NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
    content text NOT NULL DEFAULT '',
    tool_name text,
    tool_args jsonb,
    tool_status text CHECK (tool_status IN ('pending', 'denied', 'done', 'failed')),
    attachments jsonb NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_thread_idx ON chat_messages (thread_id, seq);
