// @typecheck strict
/**
 * The code of App Studio apps, next to the definition (stores/studioAppCode/codeStore.mts):
 *
 *   studio_app_code_blobs   content-addressed bytes (a file's text, a build's bundle), per app
 *   studio_app_code_files   the working tree: path -> blob, with a version per file (compare and
 *                           set per file, so two builders on different files never collide)
 *   studio_app_code_trees   a snapshot of the working tree, by its hash (the definition pins one)
 *   studio_app_code_builds  one row per build of a tree: status, diagnostics, artifacts, toolchain
 *
 * Every key holds the app, so a row of another app is unreachable through every accessor, and
 * every row goes with its app (ON DELETE CASCADE). updated_by / created_by are nullable: account
 * erasure detaches them (stores/user/erasureCoverage.js).
 */
'use strict';

const CODE_DDL = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_code_blobs (
            organization_id TEXT,
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            sha256 TEXT NOT NULL,
            content BYTEA NOT NULL,
            size INTEGER NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (app_id, sha256)
        )`,
    `CREATE TABLE IF NOT EXISTS studio_app_code_files (
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            path TEXT NOT NULL,
            sha256 TEXT NOT NULL,
            file_version INTEGER NOT NULL DEFAULT 1,
            updated_by TEXT,
            origin TEXT NOT NULL DEFAULT 'person',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (app_id, path)
        )`,
    `CREATE TABLE IF NOT EXISTS studio_app_code_trees (
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            tree_hash TEXT NOT NULL,
            entries JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (app_id, tree_hash)
        )`,
    `CREATE TABLE IF NOT EXISTS studio_app_code_builds (
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            build_id TEXT NOT NULL,
            tree_hash TEXT NOT NULL,
            status TEXT NOT NULL,
            diagnostics JSONB NOT NULL DEFAULT '[]'::jsonb,
            artifacts JSONB NOT NULL DEFAULT '{}'::jsonb,
            sourcemaps JSONB NOT NULL DEFAULT '{}'::jsonb,
            imports JSONB NOT NULL DEFAULT '{}'::jsonb,
            toolchain TEXT NOT NULL,
            created_by TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (app_id, build_id)
        )`,
    // The releases of the organisation's libraries the build was made with ({ name: release hash }): what its id names.
    "ALTER TABLE studio_app_code_builds ADD COLUMN IF NOT EXISTS libraries JSONB NOT NULL DEFAULT '{}'::jsonb",
]);

module.exports = { CODE_DDL };
