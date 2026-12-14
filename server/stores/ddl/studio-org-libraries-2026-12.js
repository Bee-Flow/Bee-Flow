// @typecheck strict
/**
 * The code libraries of an organisation (stores/studioAppCode/orgLibraries.mts):
 *
 *   studio_org_libraries          one library: a name the apps import it by, a working copy of its
 *                                 files and who changed it last
 *   studio_org_library_releases   an immutable release of a library: its files, named by the hash
 *                                 of its content, with a number per library
 *
 * Every row holds the organisation and every query is keyed by it, so a library of another
 * organisation is unreachable. created_by / updated_by are nullable: account erasure detaches
 * them (stores/user/erasureCoverage.js) and the library stays.
 */
'use strict';

const LIBRARY_DDL = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_org_libraries (
            id TEXT PRIMARY KEY,
            organization_id TEXT NOT NULL,
            name TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            files JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by TEXT,
            updated_by TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (organization_id, name)
        )`,
    `CREATE TABLE IF NOT EXISTS studio_org_library_releases (
            library_id TEXT NOT NULL REFERENCES studio_org_libraries(id) ON DELETE CASCADE,
            organization_id TEXT NOT NULL,
            release_hash TEXT NOT NULL,
            version INTEGER NOT NULL,
            files JSONB NOT NULL DEFAULT '{}'::jsonb,
            note TEXT NOT NULL DEFAULT '',
            created_by TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (library_id, release_hash),
            UNIQUE (library_id, version)
        )`,
]);

module.exports = { LIBRARY_DDL };
