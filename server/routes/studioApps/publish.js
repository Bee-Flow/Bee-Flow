// @typecheck strict
/**
 * Publish, the Nextcloud app menu, and the publish-version history (routes/studioApps/).
 *
 * Every route here that changes who can reach an app writes an audit row
 * (appStudio/publicationAudit.js).
 */

const express = require('express');
const { validate } = require('../../core/http/validate');
const studioAppStore = require('../../stores/studioAppStore');
const userStore = require('../../stores/userStore');
const { validateSharedGroupsForOrg } = require('../../auth');
const { canonicalizeAppDefinition } = require('../../appStudio/canonicalize');
const { schemaNewerError } = require('../../appStudio/schemaSince.mts');
const { gateDefinition } = require('../../appStudio/definitionGate.mts');
const { validateAppDefinition } = require('../../appStudio/validate');
const { requireAuth } = require('../../auth/permissions');
// Who can reach an app is an access-control fact, so a change to it is an
// audit event — see appStudio/publicationAudit.js.
const publicationAudit = require('../../appStudio/publicationAudit');
// "Show in the Nextcloud app menu" is served by the org's connector; these
// routes tell it to sync the moment the desired list changes, instead of
// leaving the owner to wait for its poll — see appStudio/nextcloudMenuSync.js.
const nextcloudMenuSync = require('../../appStudio/nextcloudMenuSync');
// Publish / unpublish / groups, shared with a Solution stage's on/off.
const appAudience = require('../../appStudio/appAudience');
const { PublishBody, RepublishBody, NextcloudMenuBody, RestoreBody } = require('./schemas');
const { requireManageApps, audienceFor, canBuildApps } = require('./access');
const { loadOwnedAutomations, loadDataRefs } = require('../../usecases/studioApps/appHelpers');
const { sessionUser } = require('../../core/http/sessionUser');
const { syncAppTriggers } = require('../../appStudio/triggers/triggerSync.mts');
const { syncWebhookEndpoints } = require('../../appStudio/triggers/webhook/webhookEndpoints.mts');
const { HttpError } = require('../../core/http/errors');
const { goLiveGate } = require('../../appStudio/goLive/gate.mts');
const { resumeWaitingWith } = require('../../appStudio/goLive/waitingPublication.mts');
const log = require('../../telemetry/log');

/** The check before publication, as publishing calls it (publish.waiting.test.js puts a recorder here). */
const checks = { goLiveGate, canBuildApps };

/** Making an older publication live again, and the history of publications (loaded on first use). */
const rollback = () => /** @type {typeof import('../../appStudio/goLive/rollback.mts')} */ (require('../../appStudio/goLive/rollback.mts'));
/** The watch after a go-live (loaded on first use). */
const watch = () => /** @type {typeof import('../../appStudio/goLive/watch.mts')} */ (require('../../appStudio/goLive/watch.mts'));
/** The data model changes a publication takes live, audited one by one (loaded on first use). */
const publishedModelChanges = () => /** @type {typeof import('../../usecases/studioApps/publishedModelChanges.mts')} */ (require('../../usecases/studioApps/publishedModelChanges.mts'));

const router = express.Router();

// ── Publish (org/group visibility; freezes the draft) ───────────────

router.patch('/:id/publish', requireAuth, requireManageApps, validate({ body: PublishBody }), /** @param {import('express').Request<{ id: string }>} req */ async (req, res) => {
    const userId = sessionUser(req).id;
    const app = await studioAppStore.getStudioApp(req.params.id);
    if (!app) return res.status(404).json({ error: 'App not found' });

    // Publish is owner-only (canWriteStudioApp) — app actions run automations
    // acts-as-author. Readers get a 403; everyone else the same 404 as GET.
    if (!studioAppStore.canWriteStudioApp(app, userId)) {
        const { orgIdArr, userGroups } = await audienceFor(req);
        if (studioAppStore.canReadStudioApp(app, userId, userGroups, orgIdArr)) {
            return res.status(403).json({ error: 'Only the owner can change publish state' });
        }
        return res.status(404).json({ error: 'App not found' });
    }
    const out = await publishApp(app, userId, req.body || {});
    if (!out.ok) return res.status(/** @type {number} */ (out.status)).json(out.body); // a refusal carries its status
    res.json({
        success: true,
        isPublished: out.isPublished,
        sharedGroups: out.sharedGroups,
        // Unpublish leaves the frozen copy (and its version) untouched.
        publishedVersion: out.publishedVersion,
    });
});

/**
 * Publish, unpublish or re-scope `app` as its owner `userId`, with the body of PATCH /:id/publish.
 * Also the continuation of a publication that waited for its check (appStudio/goLive/gate.mts):
 * once the round is green it publishes the same request again.
 *
 * @param {Parameters<typeof appAudience.setAppAudience>[0]['app']} app
 * @param {string} userId
 * @param {{ isPublished?: boolean, sharedGroups?: string[], expectedFingerprint?: string, goLiveAcks?: string[], removedNameReasons?: Array<{ kind: string, name: string, reason: string }> }} body
 */
async function publishApp(app, userId, body) {
    const { isPublished, sharedGroups } = body;
    const publishing = !!isPublished;

    // appStudio/appAudience.js: an ordinary app freezes its validated
    // draft; an app of a Solution stage moves only its audience (its
    // published copy is the deployed release).
    const out = await appAudience.setAppAudience({
        app, publishing, sharedGroups, actorId: userId, expectedFingerprint: body.expectedFingerprint,
        // Refuse to freeze a broken draft: canonicalize + validate the
        // CURRENT stored definition, including publish-time automation checks
        // against the owner's automations (dangling/foreign/inactive
        // automationIds block publish) AND data-reference checks against
        // the app's data model + datasets (a binding/step referencing a
        // nonexistent table/dataset/field blocks publish — hard errors
        // here, warnings on draft saves). The exact validated bytes are
        // what gets frozen, which closes the publish TOCTOU.
        validateDraft: async () => {
            const { def: canonical, refused } = canonicalizeAppDefinition(app.definition);
            // 422 schema_newer: a definition from a newer install is not frozen.
            if (refused) throw schemaNewerError(app.definition);
            const ownedAutomations = await loadOwnedAutomations(app.userId);
            const dataRefs = await loadDataRefs(app.id, app.userId);
            const { ok, errors, warnings } = validateAppDefinition(canonical, { ownedAutomations, ...dataRefs, partialChartsAsWarnings: true });
            return { ok, def: canonical, errors, warnings };
        },
        // The check before publication: access contract, dropped names, tests (appStudio/goLive/gate.mts).
        // A publication it lets through also writes an audit line per data model change it takes live.
        goLiveGate: async (def, { organizationId, sharedGroups: groups }) => publishedModelChanges().auditModelChangesOnPublish(await checks.goLiveGate({
            app, def, actorId: userId, sharedGroups: groups, organizationId, expectedFingerprint: body.expectedFingerprint,
            acks: body.goLiveAcks || [], reasons: body.removedNameReasons || [],
            resume: expectedFingerprint => resumePublish(app.id, userId, { ...body, expectedFingerprint }),
            // Kept with the waiting publication, so the server process whose check ends publishes it again.
            request: waitingRequest(body),
        }), app, userId),
        deps: {
            store: studioAppStore,
            userStore,
            validateSharedGroupsForOrg,
            // The publication audit row (appStudio/publicationAudit.js).
            audit: { auditPublishChange: (/** @type {Parameters<typeof publicationAudit.auditPublishChange>[0]} */ entry) => publicationAudit.auditPublishChange(entry) },
            notifyMenuChange: (orgId, meta) => nextcloudMenuSync.notifyMenuChange(orgId, meta),
        },
    });
    if (!out.ok) return out;
    // The server triggers follow the published copy: armed from it now, removed with an
    // unpublish (appStudio/triggers/triggerSync.mts; it never throws, the publish stands).
    await syncAppTriggers(app.id);
    // A webhook trigger of the published copy gets its address and secret (kept when it had them).
    await syncWebhookEndpoints(app.id);
    // The watch after a go-live compares the new live version with the one it replaces (never throws).
    if (publishing && out.publishedVersion != null) {
        await watch().startGoLiveWatch(app.id, {
            version: out.publishedVersion, previousVersion: app.isPublished ? app.publishedVersion ?? null : null, previousLiveAt: app.publishedAt ?? null,
        });
    }
    return out;
}

/**
 * The publication that waited for its check, once the round is green: the app as it is now,
 * still owned by the same person with permission to publish. The gate checks the original
 * fingerprint again so a later change requires a new publication request.
 * @param {string} appId
 * @param {string} userId
 * @param {Parameters<typeof publishApp>[2]} body
 */
async function resumePublish(appId, userId, body) {
    const app = await studioAppStore.getStudioApp(appId);
    if (!app || !studioAppStore.canWriteStudioApp(app, userId)) return { ok: false, status: 404, body: { code: 'app_not_found' } };
    if (!await checks.canBuildApps(userId)) return { ok: false, status: 403, body: { code: 'permission_denied' } };
    if (!body.isPublished || !body.expectedFingerprint) return { ok: false, status: 409, body: { code: 'golive.release_changed' } };
    const out = await publishApp(app, userId, body);
    if (!out.ok) log.info(`[golive] the waiting publication of ${appId} did not go through (${out.status})`);
    // The gate keeps how it ended (published, or the refusal's sentence), so the editor can say it.
    return out;
}

/**
 * The publish request as the waiting publication keeps it: only the fields publishing reads,
 * named one by one, so nothing else of a request body is ever stored.
 * @param {Parameters<typeof publishApp>[2]} body
 * @returns {Record<string, unknown>}
 */
function waitingRequest(body) {
    return {
        isPublished: !!body.isPublished,
        ...(Array.isArray(body.sharedGroups) ? { sharedGroups: body.sharedGroups } : {}),
        ...(Array.isArray(body.goLiveAcks) ? { goLiveAcks: body.goLiveAcks } : {}),
        ...(Array.isArray(body.removedNameReasons) ? { removedNameReasons: body.removedNameReasons } : {}),
    };
}

// A publication that waited for its check and was asked of another server process (or before a
// restart of this one) is published again from its stored request when the check ends here.
resumeWaitingWith((appId, userId, request) => resumePublish(appId, userId, /** @type {Parameters<typeof publishApp>[2]} */ (request)));

/**
 * PATCH /:id/nextcloud-menu — owner-only toggle for the Nextcloud app menu.
 *
 * When enabled (and the app is org-published), the organisation's Nextcloud
 * connector registers a top-menu entry for this app on its next sync, so the
 * app opens on its own page inside Nextcloud. The flag survives unpublish —
 * the connector list (routes/nextcloudStudioApps.js) filters on is_published,
 * so the entry disappears with the publish state and returns with it.
 *
 * Body: { enabled: boolean }. Enabling requires a live published copy: a menu
 * entry pointing at an app every viewer 404s on is a broken icon, not a
 * feature.
 *
 * After the write, the org's connector is asked to sync NOW and the route
 * waits (briefly) for its verdict, so the response can carry
 *   `ncConnected` — does the org have a paired connector at all, and
 *   `ncSync`      — 'synced' when the connector confirmed the OCS rows exist,
 *                   else why not (see appStudio/nextcloudMenuSync.js),
 * and the dialog can say "reload Nextcloud to see it" only when that is true,
 * and "within a few minutes" (the poll backstop) when it is not.
 */
router.patch('/:id/nextcloud-menu', requireAuth, requireManageApps, validate({ body: NextcloudMenuBody }), /** @param {import('express').Request<{ id: string }>} req */ async (req, res) => {
    const userId = sessionUser(req).id;
    const app = await studioAppStore.getStudioApp(req.params.id);
    if (!app) return res.status(404).json({ error: 'App not found' });

    // Same gate shape as publish: owner-only; readers 403, strangers 404.
    if (!studioAppStore.canWriteStudioApp(app, userId)) {
        const { orgIdArr, userGroups } = await audienceFor(req);
        if (studioAppStore.canReadStudioApp(app, userId, userGroups, orgIdArr)) {
            return res.status(403).json({ error: 'Only the owner can change the Nextcloud menu setting' });
        }
        return res.status(404).json({ error: 'App not found' });
    }

    const enabled = !!(req.body && req.body.enabled);
    if (enabled && (!app.isPublished || !app.publishedDefinition)) {
        return res.status(409).json({
            error: 'Publish the app first — the Nextcloud menu can only show published apps',
            code: 'not_published',
        });
    }

    const updated = await studioAppStore.setStudioAppNextcloudMenu(req.params.id, app.userId, enabled);
    // No row for this id and owner: the app was deleted since it was loaded.
    if (!updated) throw new HttpError(404, 'app_not_found', 'This app no longer exists. Reload the page.');
    // Not an access change on its own — the app is already org-published to
    // get here — but it puts the app in front of everyone in the
    // organisation, so it belongs on the same trail.
    await publicationAudit.auditNextcloudMenu({ app, actorId: sessionUser(req).id, enabled });

    // Never throws; a connector that is down or absent is an outcome, not
    // an error — the toggle itself has already been saved.
    const sync = app.organizationId
        ? await nextcloudMenuSync.requestMenuSync(app.organizationId, { reason: 'nextcloud_menu', appId: app.id })
        : { outcome: 'not_connected' };

    res.json({
        success: true,
        nextcloudMenu: updated.nextcloudMenu,
        ncConnected: sync.outcome !== 'not_connected',
        ncSync: sync.outcome,
    });
});

// ── Publish-version history (owner-only) ────────────────────────────

router.get('/:id/versions', requireAuth, require('./access').gateBuilder, /** @param {import('express').Request<{ id: string }>} req */ async (req, res) => {
    const userId = sessionUser(req).id;
    const app = await studioAppStore.getStudioApp(req.params.id);
    if (!app || app.userId !== userId) return res.status(404).json({ error: 'App not found' });
    const versions = await studioAppStore.listVersions(req.params.id, userId);
    // A publication also says whether it is live, its verdict and when (and on which model) it was checked.
    const published = new Map((await rollback().publishedHistory(app)).map((p) => [p.id, p]));
    res.json({
        versions: versions.map((/** @type {{ id: string }} */ v) => {
            const p = published.get(v.id);
            if (!p) return v;
            // The tables it knew that the data model of now lacks: the "Make live" confirmation names them.
            return { ...v, live: p.live, publishedVersion: p.publishedVersion, report: p.report ? { ...p.report, sameModel: p.sameModel, label: p.label } : null, ...(p.goneTables ? { goneTables: p.goneTables } : {}) };
        }),
    });
});

/**
 * POST /:id/versions/:versionId/republish: make an older publication the live version again
 * (appStudio/goLive/rollback.mts). The draft stays as it is. Refused with a sentence that names the
 * fields when the version reads fields the current data model lacks. A version that gives more
 * people access than the live one answers the check's lines as a publication does (409 with
 * `goLive`): acknowledged in `goLiveAcks`, and under `block` by a second person.
 */
router.post('/:id/versions/:versionId/republish', requireAuth, requireManageApps, validate({ body: RepublishBody }), /** @param {import('express').Request<{ id: string, versionId: string }>} req */ async (req, res) => {
    const userId = sessionUser(req).id;
    const app = await studioAppStore.getStudioApp(req.params.id);
    if (!app || app.userId !== userId) throw new HttpError(404, 'app_not_found', 'App not found');
    const acks = /** @type {{ goLiveAcks?: string[] }} */ (req.body ?? {}).goLiveAcks ?? [];
    const out = await rollback().republish({ app, versionId: req.params.versionId, actorId: userId, acks });
    if (out.ok === false && out.goLive) return res.status(out.status).json({ code: out.code, error: out.error, goLive: out.goLive });
    if (out.ok === false) throw new HttpError(out.status, out.code, out.error, out.msgs ? { missingFields: out.missingFields, msgs: out.msgs } : undefined);
    res.json(out);
});

router.post('/:id/versions/:versionId/restore', requireAuth, requireManageApps, validate({ body: RestoreBody }), async (req, res) => {
    const userId = sessionUser(req).id;
    // restoreVersion is scoped to app AND owner; it bumps definition_version
    // so open editors' CAS saves conflict instead of clobbering the restore.
    // Keep the original definition, including its project and styling. A newer
    // schema cannot be edited on this install.
    const snapshot = await studioAppStore.getVersion(req.params.id, req.params.versionId, userId);
    if (!snapshot) return res.status(404).json({ error: 'Version not found' });
    const gate = gateDefinition(snapshot.definition);
    if (gate.refused === 'schema_newer') return res.status(409).json({ error: gate.errors[0].message, code: 'schema_newer' });
    const updated = await studioAppStore.restoreVersion(req.params.id, req.params.versionId, userId, {
        expectedVersion: req.body.expectedVersion,
    });
    if (!updated) return res.status(404).json({ error: 'Version not found' });
    if (updated.refused === 'definition_changed') {
        throw new HttpError(409, 'definition_changed', 'The draft changed. Reload the latest version before restoring.');
    }
    if (updated.refused) {
        throw new HttpError(409, 'project_changed', 'The project changed or a saved file is unavailable. The draft is unchanged.');
    }
    res.json({ success: true, version: updated.definitionVersion, findings: { errors: gate.errors, warnings: gate.warnings, repairs: gate.repairs } });
});

module.exports = Object.assign(router, { checks });
