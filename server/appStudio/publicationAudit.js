// @typecheck strict
/**
 * publicationAudit.js — the record of an app's AUDIENCE changing.
 *
 * Building an app is a private act; publishing one is not. The events here are
 * the ones that change who can reach something, and they are the ones an
 * incident review asks about after the fact:
 *
 *   • published to the whole organisation, or to named groups
 *   • unpublished
 *   • a public page minted — an internet-reachable URL that needs no account,
 *     no session and no organisation membership. This is the largest exposure
 *     change the studio can make and it took one POST with no record of who,
 *     when, or which app.
 *   • that URL revoked
 *   • surfaced in the Nextcloud menu for everyone in the org
 *   • a file of the app's code written or deleted by a person (the path, its
 *     version and size: what runs in every viewer's browser changed)
 *
 * Nothing here records app CONTENT. The row names the app, its owner, who acted
 * and the audience — not the definition, not the data, not the page body. An
 * audit trail that copies what it audits becomes a second place the data lives.
 *
 * Best-effort in the same sense as auth/loginAudit.js: a publish must not fail
 * because the audit table is unavailable. A missing row is a gap in a log; a
 * throw here would refuse a publish for a reason nobody could act on.
 */
const log = require('../telemetry/log');

/** @typedef {{ id?: string, name?: string, userId?: string, organizationId?: string | null }} AppRef */

const PUBLICATION_ACTIONS = Object.freeze({
    PUBLISHED: 'studio_app_published',
    UNPUBLISHED: 'studio_app_unpublished',
    PUBLIC_PAGE_CREATED: 'studio_app_public_page_created',
    PUBLIC_PAGE_REVOKED: 'studio_app_public_page_revoked',
    NEXTCLOUD_MENU_CHANGED: 'studio_app_nextcloud_menu_changed',
    // The check before publication (appStudio/goLive/): what it found and what was acknowledged.
    GOLIVE_PASSED: 'studio_app_golive_passed',
    GOLIVE_MODEL_SAVE: 'studio_app_golive_model_save',
    GOLIVE_POLICY_CHANGED: 'studio_app_golive_policy_changed',
    // An older publication was made the live version again (appStudio/goLive/rollback.mts).
    REPUBLISHED: 'studio_app_republished',
    // App code (appStudio/code/): a file written or deleted by hand.
    CODE_FILE_CHANGED: 'studio_app_code_file_changed',
    // The code libraries of an organisation (appStudio/code/orgLibraries.mts): made, changed, released, removed.
    CODE_LIBRARY_CHANGED: 'studio_code_library_changed',
    // The administrator of the installation turned a vendor library of the fixed package off or on.
    CODE_VENDOR_CHANGED: 'studio_code_vendor_changed',
});

/** Codes and counts only: a key that is not a known count list is dropped, never a value of a row. */
const GOLIVE_KEYS = Object.freeze(['outcome', 'policy', 'verdict', 'reportId', 'codes', 'acks', 'removedNames', 'from', 'to', 'lowered', 'scope']);

/**
 * The check before publication passed, or a person changed its policy. The details hold
 * codes and counts (which kinds of change, how many acknowledged), never a definition or a row.
 * @param {{ event: string, app?: AppRef, actorId?: string | null, details?: Record<string, unknown> }} opts
 */
async function auditGoLive({ event, app, actorId, details = {} }) {
    const known = /** @type {string[]} */ (Object.values(PUBLICATION_ACTIONS));
    const action = known.includes(event) ? event : PUBLICATION_ACTIONS.GOLIVE_PASSED;
    /** @type {Record<string, unknown>} */
    const kept = {};
    for (const k of GOLIVE_KEYS) if (details[k] !== undefined) kept[k] = details[k];
    await record(action, { app, actorId, details: kept });
}

/**
 * How wide an audience a publish gives, as a word rather than a list of ids.
 * 'organisation' and 'groups' are the two answers that matter when someone asks
 * "who could see this"; the group ids are recorded alongside so the answer can
 * be made exact, but the word is what a reader scans for.
 * @param {unknown} isPublished
 * @param {unknown} sharedGroups
 */
function audienceOf(isPublished, sharedGroups) {
    if (!isPublished) return 'nobody';
    const groups = Array.isArray(sharedGroups) ? sharedGroups.filter(Boolean) : [];
    return groups.length > 0 ? 'groups' : 'organisation';
}

/**
 * @param {string} action
 * @param {{ app?: { id?: string, name?: string, userId?: string, organizationId?: string|null }, actorId?: string|null, organizationId?: string|null, details?: object }} opts
 */
async function record(action, /** @type {{app: any, actorId: any, organizationId?: any, details: any}} */ { app, actorId, organizationId, details }) {
    try {
        const userStore = require('../stores/userStore');
        await userStore.logAccessAudit(
            action,
            'studio_app',
            app?.id || 'unknown',
            actorId || 'system',
            null,
            {
                appName: app?.name || null,
                ownerId: app?.userId || null,
                ...details,
            },
            organizationId || app?.organizationId || null,
        );
    } catch (e) {
        log.error('[StudioApps] could not record', action, '-', e.message);
    }
}

/**
 * Publish state changed. `isPublished` decides which of the two actions it is.
 * @param {{ app?: AppRef, actorId?: string | null, isPublished?: boolean, sharedGroups?: string[] | null, organizationId?: string | null, publishedVersion?: number | null }} opts
 */
async function auditPublishChange({ app, actorId, isPublished, sharedGroups, organizationId, publishedVersion }) {
    await record(isPublished ? PUBLICATION_ACTIONS.PUBLISHED : PUBLICATION_ACTIONS.UNPUBLISHED, {
        app, actorId, organizationId,
        details: {
            audience: audienceOf(isPublished, sharedGroups),
            sharedGroups: Array.isArray(sharedGroups) ? sharedGroups : [],
            publishedVersion: publishedVersion ?? null,
        },
    });
}

/**
 * A public URL was minted or revoked.
 *
 * The token is NOT recorded. It is the credential — anyone holding it can open
 * the page — so writing it into a table that org admins read and support
 * exports would hand out the very thing revoking is supposed to take back. The
 * row carries a short prefix, which is enough to line an audit row up against a
 * URL somebody shows you and useless on its own.
 * @param {{ app?: AppRef, actorId?: string | null, token?: string | null, created?: boolean }} opts
 */
async function auditPublicPage({ app, actorId, token, created }) {
    await record(created ? PUBLICATION_ACTIONS.PUBLIC_PAGE_CREATED : PUBLICATION_ACTIONS.PUBLIC_PAGE_REVOKED, {
        app, actorId,
        details: {
            tokenPrefix: typeof token === 'string' && token ? `${token.slice(0, 6)}…` : null,
            reachableWithoutAccount: true,
        },
    });
}

/**
 * An older publication became the live version again: which version was live, which is live now,
 * and the snapshot. Version numbers and ids only.
 * @param {{ app?: AppRef, actorId?: string | null, details?: { fromVersion?: number | null, toVersion?: number | null, snapshotId?: string | null } }} opts
 */
async function auditRepublish({ app, actorId, details = {} }) {
    await record(PUBLICATION_ACTIONS.REPUBLISHED, {
        app, actorId,
        details: { fromVersion: details.fromVersion ?? null, toVersion: details.toVersion ?? null, snapshotId: details.snapshotId ?? null },
    });
}

/**
 * The app was added to, or removed from, the organisation's Nextcloud menu.
 * @param {{ app?: AppRef, actorId?: string | null, enabled?: boolean }} opts
 */
async function auditNextcloudMenu({ app, actorId, enabled }) {
    await record(PUBLICATION_ACTIONS.NEXTCLOUD_MENU_CHANGED, {
        app, actorId, details: { enabled: !!enabled },
    });
}

/**
 * A file of the app's code was written or deleted. The row holds the path, the file's version,
 * its size and who wrote it (person, ai, import), never its text.
 * @param {{ app?: AppRef, actorId?: string | null, path: string, change: 'written' | 'deleted', fileVersion?: number | null, bytes?: number | null, origin?: string | null }} opts
 */
async function auditCodeFile({ app, actorId, path, change, fileVersion = null, bytes = null, origin = null }) {
    await record(PUBLICATION_ACTIONS.CODE_FILE_CHANGED, {
        app, actorId,
        details: { path: String(path).slice(0, 200), change, fileVersion, bytes, origin },
    });
}

/**
 * A library of the organisation was created, saved, released or removed. The row holds the library's
 * name, what happened and the release number, never a file.
 * @param {{ orgId?: string | null, actorId?: string | null, name: string, change: 'created' | 'saved' | 'released' | 'removed', version?: number | null, files?: number | null }} opts
 */
async function auditLibrary({ orgId, actorId, name, change, version = null, files = null }) {
    await record(PUBLICATION_ACTIONS.CODE_LIBRARY_CHANGED, {
        app: { id: `library:${String(name).slice(0, 60)}`, organizationId: orgId ?? null }, actorId, organizationId: orgId ?? null,
        details: { library: String(name).slice(0, 60), change, version, files },
    });
}

/**
 * A release of a managed package was checked, approved or revoked.
 * @param {{ actorId?: string | null, name: string, off: boolean, action?: string, version?: string, revision?: string, checkId?: string, passed?: boolean }} opts
 */
async function auditVendor({ actorId, name, off, action, version, revision, checkId, passed }) {
    const vendor = String(name).slice(0, 60);
    await record(PUBLICATION_ACTIONS.CODE_VENDOR_CHANGED, {
        app: { id: `vendor:${vendor}` }, actorId,
        details: { vendor, off, ...(action && { action, version, revision, checkId, passed }) },
    });
}

module.exports = {
    PUBLICATION_ACTIONS,
    auditLibrary,
    auditVendor,
    audienceOf,
    auditPublishChange,
    auditPublicPage,
    auditNextcloudMenu,
    auditGoLive,
    auditRepublish,
    auditCodeFile,
};
