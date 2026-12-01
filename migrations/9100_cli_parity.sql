-- CLI parity: dismissed prompt suggestions and the file a site change writes.

ALTER TABLE site_drafts ADD COLUMN dismissed_at timestamptz;

ALTER TABLE site_changes
    ADD COLUMN path text,
    ADD COLUMN content text,
    ADD COLUMN title text,
    ADD COLUMN status text NOT NULL DEFAULT 'ready'
        CHECK (status IN ('ready', 'in_review', 'discarded')),
    ADD COLUMN branch text;
