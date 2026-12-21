// @typecheck strict
/**
 * appAudience.js — who an app reaches: publish, unpublish and the groups,
 * with the publication audit and the Nextcloud menu nudge. Extracted from the
 * publish route (PATCH /api/studio-apps/:id/publish) so the stage operator's
 * on/off (design 4.3) goes through the same code, and the same gates, as the
 * owner's publish dialog.
 *
 * Two kinds of app, two writers:
 *   - an ordinary app: a publish FREEZES the working definition, which the
 *     caller has validated (`validateDraft`), through setStudioAppPublished;
 *   - an app of a Solution stage (managed): the published copy is the
 *     deployed release and belongs to the deploy, so only the audience moves,
 *     through setStudioAppAudience. Publishing one that was never deployed is
 *     refused: there is nothing to serve.
 *
 * Answers a verdict instead of writing a response, so the route keeps its
 * own HTTP and this module needs no request:
 *   { ok: true, isPublished, sharedGroups, publishedVersion, managed }
 *   { ok: false, status, body }
 *
 * Collaborators are injected (`deps`); the route passes its own modules.
 */

'use strict';

const { isMemberOfOrg, membershipFor, parseGroupIds } = require('../auth/orgMembership');

/**
 * The owner's organisation: their own, else the first organisation one of
 * their groups belongs to. Null when they have neither.
 *
 * @param {string} userId
 * @param {{ getUser: Function, getAllGroups: Function }} userStore
 * @returns {Promise<string|null>}
 */
async function resolveOwnerOrgId(userId, userStore) {
    const owner = await userStore.getUser(userId, { accessOnly: true });
    if (owner?.organizationId) return owner.organizationId;
    const ids = parseGroupIds(owner);
    if (!ids.length) return null;
    const groups = await userStore.getAllGroups({ accessIds: ids });
    return membershipFor(owner, groups)[0]?.orgId || null;
}

/**
 * @param {number} status
 * @param {Record<string, unknown>} body
 */
const refuse = (status, body) => ({ ok: false, status, body });

/**
 * The organisation a FIRST publish stamps. Group-scoped publishes derive it
 * from THOSE groups (the owner can be in several organisations); a publish to
 * the whole organisation falls back to the owner's.
 *
 * @returns {Promise<{ organizationId: string | null }|{ refusal: ReturnType<typeof refuse> }>}
 * @param {{ userId: string }} app
 * @param {string[] | null | undefined} sharedGroups
 * @param {{ getUser: Function, getAllGroups: Function }} userStore
 */
async function firstPublishOrg(app, sharedGroups, userStore) {
    if (!sharedGroups?.length) return { organizationId: await resolveOwnerOrgId(app.userId, userStore) };
    const owner = await userStore.getUser(app.userId, { accessOnly: true });
    const allGroups = await userStore.getAllGroups({ accessIds: [...sharedGroups, ...parseGroupIds(owner)] });
    const byId = new Map(allGroups.map((/** @type {{ id: string, organizationId?: string | null }} */ g) => [g.id, g]));
    const orgs = new Set();
    for (const gid of sharedGroups) {
        const g = byId.get(gid);
        if (!g) return { refusal: refuse(400, { error: `Unknown group: ${gid}` }) };
        if (g.organizationId) orgs.add(g.organizationId);
    }
    if (orgs.size === 0) return { refusal: refuse(400, { error: 'Cannot publish: shared groups have no organisation' }) };
    if (orgs.size > 1) return { refusal: refuse(400, { error: 'Cannot publish to groups across multiple organisations' }) };
    const organizationId = [...orgs][0];
    if (!owner || !isMemberOfOrg(owner, allGroups, organizationId)) {
        return { refusal: refuse(403, { error: 'The app owner must belong to the selected organisation.' }) };
    }
    return { organizationId };
}

/**
 * @typedef {{
 *   store: { setStudioAppPublished: Function, setStudioAppAudience: Function, managedInfoOfApp?: Function },
 *   userStore: { getUser: Function, getAllGroups: Function },
 *   validateSharedGroupsForOrg: (orgId: string|null, groups: any) => Promise<string[]|undefined>,
 *   audit: { auditPublishChange: Function },
 *   notifyMenuChange?: (orgId: string, meta: object) => void,
 *   codeGate?: (input: { appId: string, ownerId: string, orgId: string | null, def: unknown }) => Promise<{ status: number, body: Record<string, unknown> } | null>,
 * }} AudienceDeps
 */

/**
 * Validate the same proposed audience for the preview, checks, approval and write. An
 * unstamped draft without an organisation can still show the check and explain what is missing.
 * Stage operators supply an already authorised organisation. Unpublishing needs no new one.
 * @param {{ userId: string, organizationId?: string|null, sharedGroups?: string[]|null }} app
 * @param {{ sharedGroups?: string[]|null, publishing?: boolean, organizationId?: string|null }} choice
 * @param {Pick<AudienceDeps,'userStore'|'validateSharedGroupsForOrg'>} [deps]
 */
async function publicationAudience(app, { sharedGroups, organizationId, publishing: publish }, deps = audienceReaders()) {
    const publishing = publish !== false;
    let stampOrg = organizationId;
    const selected = sharedGroups ?? app.sharedGroups ?? [];
    if (publishing && selected.some(id => typeof id !== 'string' || !id.trim())) {
        return { refusal: refuse(400, { error: 'Choose a valid group.' }) };
    }
    if (stampOrg === undefined && publishing && !app.organizationId) {
        const first = await firstPublishOrg(app, selected, deps.userStore);
        if ('refusal' in first) return first;
        stampOrg = first.organizationId;
    }
    const effectiveOrg = app.organizationId || stampOrg || null;
    const result = await validatedGroups(effectiveOrg, publishing ? selected : sharedGroups, deps);
    if ('refusal' in result) return result;
    return { stampOrg, effectiveOrg, groups: sharedGroups == null ? undefined : result.groups };
}

function audienceReaders() {
    return { userStore: require('../stores/userStore'), validateSharedGroupsForOrg: require('../auth/permissions').validateSharedGroupsForOrg };
}

/**
 * @param {string|null} orgId
 * @param {string[] | null | undefined} selected
 * @param {Pick<AudienceDeps,'validateSharedGroupsForOrg'>} deps
 * @returns {Promise<{ groups: string[] | undefined } | { refusal: ReturnType<typeof refuse> }>}
 */
async function validatedGroups(orgId, selected, deps) {
    try {
        return { groups: await deps.validateSharedGroupsForOrg(orgId, selected) };
    } catch (e) {
        if (Number(e?.status) >= 400 && Number(e?.status) < 500) {
            return { refusal: refuse(e.status, { error: /** @type {Error} */ (e).message }) };
        }
        throw e;
    }
}

/**
 * Only a green, current build of the app's code components goes live (code/publishGate.mts),
 * for an ordinary publish (its validated draft) and a stage's (its deployed release) alike.
 * Null when nothing is published or the definition has no code.
 *
 * @param {{ id: string, userId: string, definition?: unknown, publishedDefinition?: unknown }} app
 * @param {{ publishing: boolean, managed: boolean, validatedDef: unknown, orgId: string | null }} attempt
 * @param {AudienceDeps} deps
 */
async function codeGateRefusal(app, { publishing, managed, validatedDef, orgId }, deps) {
    if (!publishing) return null;
    const def = managed ? app.publishedDefinition : (validatedDef ?? app.definition);
    const gate = deps.codeGate || require('./code/publishGate.mts').codeBuildRefusal;
    const out = await gate({ appId: app.id, ownerId: app.userId, orgId, def });
    return out ? refuse(out.status, out.body) : null;
}

/**
 * The check before publication (appStudio/goLive/gate.mts), on the validated bytes and with the
 * organisation a first publication stamps, so that organisation's minimum holds too. Null where
 * the caller brings no check.
 *
 * @param {((def: unknown, ctx: { organizationId: string | null, sharedGroups?: string[] }) => Promise<GoLiveVerdict>) | undefined} goLiveGate
 * @param {unknown} validatedDef
 * @param {string | null} organizationId
 * @param {string[] | undefined} sharedGroups
 * @returns {Promise<GoLiveVerdict | null>}
 */
async function goLiveVerdict(goLiveGate, validatedDef, organizationId, sharedGroups) {
    if (typeof goLiveGate !== 'function') return null;
    return goLiveGate(validatedDef, { organizationId, sharedGroups });
}

/**
 * The check's reasons and audit, once the publication and evidence have committed.
 * @param {GoLiveVerdict} goLive
 * @param {string} appId
 */
async function afterGoLive(goLive, appId) {
    if (!goLive.ok || typeof goLive.after !== 'function') return;
    try { await goLive.after(); } catch (e) { require('../telemetry/log').warn(`[golive] after publishing ${appId}: ${/** @type {Error} */ (e).message}`); }
}

/**
 * @typedef {{ ok: boolean, status?: number, body?: Record<string, unknown>, guard?: import('../stores/studioApp/releaseRead.mts').ReleaseGuard, after?: () => Promise<void> }} GoLiveVerdict
 */

/**
 * Publish, unpublish or re-scope an app.
 *
 * `app` is the row from studioAppStore.getStudioApp. `sharedGroups` undefined
 * keeps the stored groups. `organizationId` is the organisation to stamp; on
 * a first publish it is derived when omitted. `validateDraft` canonicalises
 * and validates an ordinary app's working definition for a publish; it is
 * never called for an app of a Solution stage.
 *
 * @param {{
 *   app: any,
 *   publishing: boolean,
 *   sharedGroups?: string[]|null,
 *   organizationId?: string|null,
 *   actorId: string,
 *   expectedFingerprint?: string,
 *   validateDraft?: () => Promise<{ ok: boolean, def?: any, errors?: any[], warnings?: any[] }>,
 *   goLiveGate?: (def: unknown, ctx: { organizationId: string | null, sharedGroups?: string[] }) => Promise<GoLiveVerdict>,
 *   deps: AudienceDeps,
 * }} args
 * @returns {Promise<{ ok: boolean, status?: number, body?: object, isPublished?: boolean, sharedGroups?: string[],
 *   publishedVersion?: number|null, managed?: boolean }>}  a refusal (`status`, `body`) or the new audience
 */
async function setAppAudience({ app, publishing, sharedGroups, organizationId, actorId, validateDraft, goLiveGate, deps, expectedFingerprint }) {
    const { store, audit } = deps;
    // A store without the lookup (a handler test's double) has no stages;
    // the real store's publish writer refuses a managed app on its own anyway.
    const managed = typeof store.managedInfoOfApp === 'function' ? await store.managedInfoOfApp(app) : null;
    if (publishing && managed && expectedFingerprint) return releaseChanged();

    let validatedDef;
    if (publishing && !managed && typeof validateDraft === 'function') {
        const verdict = await validateDraft();
        if (!verdict.ok) {
            return refuse(422, { error: 'Fix the app\'s validation errors before publishing', errors: verdict.errors, warnings: verdict.warnings });
        }
        validatedDef = verdict.def;
    }
    if (publishing && managed && !app.publishedDefinition) {
        return refuse(409, {
            error: 'This app has no deployed release yet. Deploy a release to this stage first.',
            code: 'app.not_deployed',
        });
    }
    const audience = await publicationAudience(app, { sharedGroups, publishing, organizationId }, deps);
    if ('refusal' in audience) return audience.refusal;
    const { stampOrg, effectiveOrg, groups: cleanedGroups } = audience;
    if (publishing && !effectiveOrg) return refuse(400, { error: 'Cannot publish: owner has no organisation' });
    const blocked = await codeGateRefusal(app, { publishing, managed: !!managed, validatedDef, orgId: effectiveOrg }, deps);
    if (blocked) return blocked;
    const goLive = publishing && !managed ? await goLiveVerdict(goLiveGate, validatedDef, effectiveOrg, cleanedGroups) : null;
    if (goLive && !goLive.ok) return refuse(/** @type {number} */ (goLive.status), /** @type {Record<string, unknown>} */ (goLive.body));

    let ok;
    let publishedVersion;
    if (managed) {
        ok = await store.setStudioAppAudience(app.id, app.userId, {
            isPublished: publishing, sharedGroups: cleanedGroups, organizationId: stampOrg,
        });
        publishedVersion = app.publishedVersion ?? null;
    } else {
        // app.definitionVersion is the version validatedDef was read at: it
        // travels with the def, so published_version names the draft that
        // actually went live.
        ok = await store.setStudioAppPublished(
            app.id, publishing, app.userId, cleanedGroups, stampOrg, validatedDef,
            publishing ? app.definitionVersion : undefined, ...(goLive?.guard ? [goLive.guard] : []),
        );
        publishedVersion = publishing ? app.definitionVersion : (app.publishedVersion ?? null);
    }
    if (!ok && goLive?.guard) return releaseChanged();
    if (!ok) return refuse(500, { error: 'Failed to update published status' });
    if (goLive) await afterGoLive(goLive, app.id);

    // After the store write, so the trail never claims a publish that did not
    // take. Best-effort: it cannot fail the publish.
    await audit.auditPublishChange({
        app, actorId, isPublished: publishing, sharedGroups: cleanedGroups,
        organizationId: effectiveOrg, publishedVersion,
    });
    // The connector lists only PUBLISHED apps with the menu flag, so a publish
    // or unpublish of a flagged app adds or removes its icon. Fire-and-forget.
    if (app.nextcloudMenu && effectiveOrg && typeof deps.notifyMenuChange === 'function') {
        deps.notifyMenuChange(effectiveOrg, { reason: publishing ? 'publish' : 'unpublish', appId: app.id });
    }
    return { ok: true, isPublished: publishing, sharedGroups: cleanedGroups, publishedVersion, managed: !!managed };
}

function releaseChanged() {
    return refuse(409, {
        code: 'golive.release_changed', error: 'The app or its checks changed before publication. Review the current version and publish again.',
        msgs: [{ key: 'studio_release.changed' }],
    });
}

module.exports = { setAppAudience, resolveOwnerOrgId, publicationAudience };
