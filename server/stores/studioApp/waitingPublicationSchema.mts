/**
 * The table of the publication that waits for its check (queries in ./waitingPublications.mts;
 * ./schema.js runs it next to the other tables of the check). A leaf, so the schema and the store
 * need not import each other.
 *
 * One row per app: the newest publication that was told to wait (a newer one replaces it, under a
 * new `ticket`). `created_by` is who asked; `request` is what they asked (the publish body: audience,
 * acknowledgements, reasons), so any server process can publish it again once the round is green.
 * `state` is waiting, published or refused; `msg` the sentence of the end as a key with values
 * (never an English text); `taken_at` when a process took it to publish it again. Ended rows go after
 * the time the end stays readable (appStudio/goLive/waitingPublication.mts KEEP_MS); the rows go with
 * their app (the foreign key), and with the account of who asked (stores/user/erasureCoverage.js).
 */
export const WAITING_PUBLICATION_DDL = `
        CREATE TABLE IF NOT EXISTS studio_app_golive_waiting (
            app_id TEXT PRIMARY KEY REFERENCES studio_apps(id) ON DELETE CASCADE,
            ticket TEXT NOT NULL,
            created_by TEXT,
            request JSONB,
            state TEXT NOT NULL DEFAULT 'waiting',
            msg JSONB,
            published_version INT,
            since TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            taken_at TIMESTAMPTZ,
            ended_at TIMESTAMPTZ,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_studio_app_golive_waiting_ended ON studio_app_golive_waiting(ended_at) WHERE ended_at IS NOT NULL;
`;
