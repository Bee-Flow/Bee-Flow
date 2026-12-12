/**
 * The tables and columns of the check before publication (queries in ./goLiveReports.mts; ./schema.js
 * runs them). A leaf, so the schema and the store need not import each other.
 */

/**
 * The tables, created next to the other studio tables (./schema.js). studio_app_golive_watch is the
 * watch after a version goes live (jobs/studioAppGoLiveWatch.mts): one row per go-live, with the
 * version that went live, the one it replaced and when that one went live (the baseline window).
 * `status`: watching, alerted (one notice and one mail went out), green (the window ended without a
 * finding), superseded (a newer go-live replaced it). `findings` holds codes, action ids and counts,
 * never a row value or an error text. `checked_at` is when a pass last looked at it: a pass takes the
 * open watches it looked at longest ago first, so every watch gets its turn.
 */
export const GOLIVE_DDL = `
        CREATE TABLE IF NOT EXISTS studio_app_golive_reports (
            id TEXT PRIMARY KEY,
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            fingerprint TEXT NOT NULL,
            tier TEXT NOT NULL,
            verdict TEXT NOT NULL,
            report JSONB NOT NULL DEFAULT '{}'::jsonb,
            platform_version TEXT,
            created_by TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_studio_app_golive_reports_app ON studio_app_golive_reports(app_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_studio_app_golive_reports_print ON studio_app_golive_reports(app_id, fingerprint);
        CREATE TABLE IF NOT EXISTS studio_app_removed_names (
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            name TEXT NOT NULL,
            reason TEXT NOT NULL,
            created_by TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (app_id, kind, name)
        );
        ALTER TABLE studio_app_removed_names ADD COLUMN IF NOT EXISTS reason_msg JSONB;
        CREATE TABLE IF NOT EXISTS studio_app_golive_watch (
            id TEXT PRIMARY KEY,
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            version INT,
            previous_version INT,
            previous_live_at TIMESTAMPTZ,
            started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            ends_at TIMESTAMPTZ NOT NULL,
            status TEXT NOT NULL DEFAULT 'watching',
            findings JSONB NOT NULL DEFAULT '[]'::jsonb,
            alerted_at TIMESTAMPTZ,
            closed_at TIMESTAMPTZ,
            checked_at TIMESTAMPTZ
        );
        CREATE INDEX IF NOT EXISTS idx_studio_app_golive_watch_app ON studio_app_golive_watch(app_id, started_at DESC);
        CREATE INDEX IF NOT EXISTS idx_studio_app_golive_watch_open ON studio_app_golive_watch(started_at) WHERE status = 'watching';
`;

/**
 * The two lanes of studio_app_versions: `published` (a publication, kept up to
 * STUDIO_APP_PUBLISHED_VERSIONS) and `checkpoint` (a builder checkpoint or restore point, kept up to
 * the checkpoint cap), pruned each on its own, so a checkpoint never pushes a publication out. Rows
 * written before the lanes existed are sorted by their summary, once per start (a no-op after the
 * first). `studio_apps.published_snapshot_id` names the snapshot that is live: the newest
 * publication, or the older one a person made live again (stores/studioApp/republish.mts).
 *
 * A publication written before publications recorded their version number has none. The newest one
 * of an app takes the app's `published_version` when it holds the definition that is live (a deploy
 * can have moved the live copy past it), so making it live again keeps the version known; an older
 * unstamped one is refused by republish.mts. A no-op once every newest publication is stamped.
 */
const VERSION_LANE_COLUMNS: readonly string[] = [
    `ALTER TABLE studio_app_versions ADD COLUMN IF NOT EXISTS lane TEXT NOT NULL DEFAULT 'checkpoint'`,
    `UPDATE studio_app_versions SET lane = 'published' WHERE summary = 'Published' AND lane = 'checkpoint'`,
    // On a new database this runs before the migration that adds the column to studio_apps; the same statement as there.
    `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS published_version INTEGER`,
    `UPDATE studio_app_versions v SET published_version = a.published_version
       FROM studio_apps a
      WHERE a.id = v.app_id AND v.lane = 'published' AND v.published_version IS NULL
        AND a.published_version IS NOT NULL AND v.definition = a.published_definition
        AND v.id = (SELECT w.id FROM studio_app_versions w WHERE w.app_id = v.app_id AND w.lane = 'published'
                     ORDER BY w.created_at DESC, w.id DESC LIMIT 1)`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_versions_lane ON studio_app_versions(app_id, lane, created_at DESC)`,
    `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS published_snapshot_id TEXT`,
];

/**
 * The columns. `golive_preexisting` is added with the default TRUE, so every app that exists
 * when the column arrives is marked in that one statement, and then defaults to FALSE for every
 * app made after it: the one-time exemption cannot reach a new app, and a crash between the two
 * statements leaves at most the default to set again at the next start.
 */
export const GOLIVE_COLUMNS: readonly string[] = Object.freeze([
    `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS golive_policy TEXT`,
    `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS golive_baseline_at TIMESTAMPTZ`,
    `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS golive_preexisting BOOLEAN NOT NULL DEFAULT TRUE`,
    `ALTER TABLE studio_apps ALTER COLUMN golive_preexisting SET DEFAULT FALSE`,
    `ALTER TABLE studio_app_versions ADD COLUMN IF NOT EXISTS data_model JSONB`,
    `ALTER TABLE studio_app_versions ADD COLUMN IF NOT EXISTS published_version INT`,
    `ALTER TABLE studio_app_versions ADD COLUMN IF NOT EXISTS report_id TEXT`,
    // The tests a publication went live with (id, name, revision), under every policy: "What changes" compares with them.
    `ALTER TABLE studio_app_versions ADD COLUMN IF NOT EXISTS published_tests JSONB`,
    ...VERSION_LANE_COLUMNS,
]);
