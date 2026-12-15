// @typecheck
/**
 * The Versions tab (Studio → Automations handoff 5, artboard 5d).
 *
 *   GET /:id/versions                        the history, grouped-ready
 *   GET /:id/versions/:ref                   one version, read-only
 *   GET /:id/versions/:ref/fielddiff/:other  per-field changes of :ref against :other
 *   PUT /:id/versions/:ref/name              name a version (a milestone), null clears it
 *
 * A version reference (`:ref`, `:other`) is a version NUMBER, 'live' (the
 * version runs execute), 'working' (the one being edited) or, for the
 * read-only view and as before, a version row id.
 *
 * The working copy is the definition as saved, not its version row: a
 * layout-only save moves positions without writing a version
 * (automation/diffSummary.js planVersionWrite), so the row of the working
 * version can lag the canvas by a drag. The live version reads the live copy
 * for the same reason.
 *
 * Registered by versions.js. Handlers come from a factory so a test hands in
 * its own store and access guard.
 */

'use strict';

const { z, typeError } = require('../../utils/zod');
const { closedObject } = require('../../core/http/schemaParts');
const { HttpError } = require('../../core/http/errors');
const { fieldDiff, describeChange, isLayoutOnlyChange, stepIdsOf } = require('../../automation/diffSummary');
const telemetryLog = require('../../telemetry/log');

const MAX_NAME = 80;
const NAME_TEXT = `name is the milestone name (at most ${MAX_NAME} characters), or null to clear it.`;
// On the route itself (versions.js) and again in rename, which tests mount bare.
const NameBody = closedObject({
    name: z.string({ error: typeError({ invalid: NAME_TEXT, required: NAME_TEXT }) }).trim().max(MAX_NAME, NAME_TEXT).nullable(),
}, 'Naming a version');

/**
 * History can refer to an agent that was unshared, unpublished or belongs
 * to somebody else. Resolve names with today's viewer and runtime rules.
 * A missing permission leaves the original reference in the comparison.
 * @param {{ agent: string[], viewerId?: string }} lookup
 * @param {{ getUser?: Function, getForRuntime?: Function }} [deps]
 */
async function defaultResolveNames({ agent, viewerId }, deps = {}) {
    const out = { agent: Object.create(null) };
    if (!viewerId || !agent.length) return out;
    const getUser = deps.getUser || require('../../stores/userStore').getUser;
    const getForRuntime = deps.getForRuntime || require('../../stores/agentStore').getForRuntime;
    const { isActiveAccount } = require('../../auth/accountStatusGate');
    const { groupsOf } = require('../../automation/access');
    const { mayAutomationUseAgent } = require('../../core/automationModel/agentCatalog');
    const viewer = await getUser(viewerId);
    if (!isActiveAccount(viewer)) return out;
    const identity = { userId: viewerId, orgId: viewer.organizationId || null, groups: groupsOf(viewer) };
    for (const id of new Set(agent.slice(0, 20))) {
        try {
            const a = await getForRuntime(id);
            if (!mayAutomationUseAgent(a, identity)) continue;
            if (a.organization_id && a.organization_id !== identity.orgId) continue;
            if (typeof a.name === 'string' && a.name.trim()) out.agent[id] = a.name.trim();
        } catch (err) { telemetryLog.debug('a name is a nicety; the id stays', err); }
    }
    return out;
}

function agentIdsOf(def) {
    const ids = new Set();
    const visit = (steps) => {
        for (const s of Array.isArray(steps) ? steps : []) {
            if (!s || typeof s !== 'object') continue;
            if (typeof s.agentId === 'string' && s.agentId) ids.add(s.agentId);
            if (s.type === 'loop') visit(s.body);
            if (s.type === 'parallel') for (const b of Array.isArray(s.branches) ? s.branches : []) visit(b);
        }
    };
    visit(def?.steps);
    for (const g of Object.values(def?.layers && typeof def.layers === 'object' ? def.layers : {})) visit(g?.steps);
    return [...ids];
}

/**
 * @param {{
 *   store: { getAutomation: Function, listVersions: Function, getVersion: Function,
 *            getVersionByNumber: Function, renameVersion: Function, countRunsByVersion: Function },
 *   access: { guard: (req, res, a, need) => Promise<object|null> },
 *   resolveNames?: (ids: { agent: string[], viewerId?: string }) => Promise<{ agent?: Record<string, string> }>,
 *   log?: { warn: Function },
 * }} deps
 */
function makeVersionHistoryHandlers(deps) {
    const { store, access } = deps;
    const resolveNames = deps.resolveNames || defaultResolveNames;
    const log = deps.log || require('../../telemetry/log');

    /**
     * @param {string} need
     */
    async function load(/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, need) {
        const a = await store.getAutomation(req.params.id);
        if (!a) { res.status(404).json({ error: 'Not found' }); return null; }
        if (!await access.guard(req, res, a, need)) return null;
        return a;
    }

    function flagsFor(a, version) {
        const isLive = a.liveVersion != null && version === a.liveVersion;
        return {
            isLive,
            liveSince: isLive ? (a.liveAt || null) : null,
            isEditing: version === a.version,
        };
    }

    /** The definition a version stands for (see the header on working and live). */
    function effectiveDefinition(a, version, row) {
        if (version === a.version && a.definition) return a.definition;
        if (a.liveVersion != null && version === a.liveVersion && a.liveDefinition) return a.liveDefinition;
        return row?.definition || {};
    }

    /**
     * Resolve a reference to `{ version, row, definition }`, or throw 404/400.
     * A version row that went missing (legacy automations) still resolves for the
     * working and live copies, which are on the automation itself.
     */
    async function resolveRef(a, ref) {
        /** @type {number | null} */
        let n = null;
        let row = null;
        if (ref === 'live') {
            if (a.liveVersion == null) throw new HttpError(404, 'never_live', 'This automation has never been live.');
            n = a.liveVersion;
        } else if (ref === 'working' || ref === 'current') {
            n = a.version;
        } else if (/^\d{1,9}$/.test(ref)) {
            n = Number(ref);
        } else {
            row = await store.getVersion(ref);
            if (!row) throw new HttpError(404, 'version_not_found', 'Version not found');
            if (row.automationId !== a.id) throw new HttpError(400, 'version_mismatch', 'Version does not belong to this automation');
            n = row.version;
        }
        if (!row) row = await store.getVersionByNumber(a.id, n);
        const onAutomation = n === a.version || (a.liveVersion != null && n === a.liveVersion);
        if (!row && !onAutomation) throw new HttpError(404, 'version_not_found', 'Version not found');
        return { version: n, row, definition: effectiveDefinition(a, n, row) };
    }

    async function list(/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) {
        const a = await load(req, res, 'view');
        if (!a) return;
        const rows = await store.listVersions(a.id);
        let runs = null;
        try { runs = await store.countRunsByVersion(a.id); }
        catch (e) { log.warn(`[automation versions] run counts for ${a.id}: ${/** @type {Error} */ (e).message}`); }
        const versions = rows.map((r) => ({
            ...r,
            savedBy: r.savedBy || { id: r.savedByUserId || null, name: r.savedByName || null },
            ...flagsFor(a, r.version),
            runs: runs ? (runs.get(r.version) || { total: 0, failed: 0 }) : null,
        }));
        res.json({
            versions,
            liveVersion: a.liveVersion ?? null,
            workingVersion: a.version ?? null,
            pendingChanges: a.pendingChanges ?? 0,
        });
    }

    async function getOne(/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) {
        const a = await load(req, res, 'view');
        if (!a) return;
        const { version, row, definition } = await resolveRef(a, req.params.versionId);
        res.json({
            version: {
                ...(row || { id: null, automationId: a.id, version, savedByUserId: null, savedAt: null, name: null, description: null, descriptionJson: null, isLayoutOnly: false }),
                version,
                definition,
                ...flagsFor(a, version),
                readOnly: true,
            },
        });
    }

    async function diff(/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res) {
        const a = await load(req, res, 'view');
        if (!a) return;
        const target = await resolveRef(a, req.params.versionId);
        const base = await resolveRef(a, req.params.other);
        // fullText: a changed code step, prompt or message carries its whole text for the line diff.
        let changes = fieldDiff(base.definition, target.definition, { fullText: true });
        if (changes.some((c) => c.path === 'agentId')) {
            try {
                const names = await resolveNames({ viewerId: req.session.user.id, agent: [...new Set([...agentIdsOf(base.definition), ...agentIdsOf(target.definition)])] });
                changes = fieldDiff(base.definition, target.definition, { names, fullText: true });
            } catch (e) { log.warn(`[automation versions] agent names for ${a.id}: ${/** @type {Error} */ (e).message}`); }
        }
        const layoutOnly = changes.length === 0 && isLayoutOnlyChange(base.definition, target.definition);
        const described = describeChange(changes, { reordered: changes.length === 0 && !layoutOnly });
        res.json({
            version: target.version,
            other: base.version,
            changes,
            stepIds: stepIdsOf(changes),
            descriptionJson: described.entries,
            description: described.text,
            layoutOnly,
        });
    }

    async function rename(req, /** @type {import('express').Response} */ res) {
        const a = await load(req, res, 'edit');
        if (!a) return;
        const ref = req.params.versionId;
        if (!/^\d{1,9}$/.test(ref)) throw new HttpError(400, 'invalid_version', 'Name a version by its number.');
        const parsed = NameBody.safeParse(req.body ?? {});
        if (!parsed.success) throw new HttpError(400, 'invalid_request', parsed.error.issues[0]?.message || NAME_TEXT);
        const name = parsed.data.name && parsed.data.name.length ? parsed.data.name : null;
        const out = await store.renameVersion(a.id, Number(ref), name);
        if (!out) throw new HttpError(404, 'version_not_found', 'Version not found');
        res.json({ version: { ...out, ...flagsFor(a, out.version) } });
    }

    return { list, getOne, diff, rename };
}

module.exports = { makeVersionHistoryHandlers, defaultResolveNames, agentIdsOf, MAX_NAME, NameBody };
