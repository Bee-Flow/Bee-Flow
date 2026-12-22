// @typecheck strict
const { createHash } = require('node:crypto');
const { HttpError } = require('../core/http/errors');
const { UnknownFrameworkError, FrameworkLockedError } = require('./frameworkPolicyErrors');
const { isSecurityTxtPolicyOrg } = require('./securityTxtPolicy');

/**
 * @typedef {import('../stores/compliance/controls').ControlsRow} ControlsRow
 * @typedef {import('./frameworkPolicyErrors').FrameworkLock} FrameworkLock
 * @typedef {import('express').Request | null} ControlRequest
 * @typedef {{id: string, regulation: string, enabled: boolean, active: boolean, core: boolean,
 *   locked: 'ceiling' | 'not_granted' | null, lock: FrameworkLock | null, relevance: string}} FrameworkEntry
 * @typedef {{choices: Record<string, boolean>, draftChoices: Record<string, boolean>, changed: Record<string, boolean>}} Choices
 * @typedef {{revision?: string, enabled?: boolean, frameworks?: Record<string, boolean>}} ControlPatch
 */

/**
 * @param {string} orgId
 * @param {ControlsRow} controls
 * @param {FrameworkEntry[]} entries
 * @param {boolean} canManage
 */
function controlsResponse(orgId, controls, entries, canManage) {
    const revision = createHash('sha256').update(JSON.stringify([
        orgId, controls.revision, entries.map(e => [e.id, e.enabled, e.locked]),
    ])).digest('hex');
    const visible = entries.map(fw => {
        if (fw.locked) return { ...fw, enabled: false, active: false, relevance: null };
        const draftEnabled = controls.draft_choices[fw.id];
        return {
            ...fw,
            enabled: controls.enabled ? fw.enabled : draftEnabled ?? fw.enabled,
            savedEnabled: fw.enabled,
            ...(draftEnabled === undefined ? {} : { draftEnabled }),
        };
    });
    return {
        organizationId: orgId, enabled: controls.enabled, canManage, revision,
        canPublishSecurityTxt: isSecurityTxtPolicyOrg(orgId) && entries.some(fw => fw.id === 'cra' && !fw.locked),
        scopeChangedAt: controls.scope_changed_at, frameworks: visible,
    };
}

/**
 * @param {Map<string, FrameworkEntry>} entries
 * @param {Record<string, boolean> | undefined} patch
 * @param {Choices} selection
 * @param {boolean} dormant
 * @param {boolean} legacy
 */
function applyFrameworkChoices(entries, patch, { choices, draftChoices, changed }, dormant, legacy) {
    for (const [id, selected] of Object.entries(patch || {})) {
        const fw = entries.get(id);
        if (!fw) throw new UnknownFrameworkError(id);
        if (fw.locked && (selected || !legacy)) {
            if (!fw.lock) throw new HttpError(503, 'framework_policy_unavailable', 'Framework policy unavailable.');
            throw new FrameworkLockedError(id, fw.locked, fw.lock);
        }
        if (dormant) {
            if ((draftChoices[id] ?? fw.enabled) === selected) continue;
            if (fw.enabled === selected) delete draftChoices[id];
            else draftChoices[id] = selected;
        } else {
            if (fw.enabled === selected && !Object.hasOwn(draftChoices, id)) continue;
            choices[id] = selected;
            delete draftChoices[id];
        }
        changed[id] = selected;
    }
}

/** @param {Map<string, FrameworkEntry>} entries @param {Choices} selection */
function publishDraftChoices(entries, { choices, draftChoices, changed }) {
    for (const fw of entries.values()) {
        const selected = draftChoices[fw.id] ?? fw.enabled;
        if (fw.locked) {
            // Keep the intended setting in the dormant selection. A
            // later grant never publishes it on its own.
            if (selected) draftChoices[fw.id] = true;
            choices[fw.id] = false;
        } else if (Object.hasOwn(draftChoices, fw.id)) {
            choices[fw.id] = selected;
            changed[fw.id] = selected;
            delete draftChoices[fw.id];
        }
    }
}

/**
 * @template Context
 * @param {{
 *   complianceStore: Pick<typeof import('../stores/complianceStore'), 'getControls' | 'updateControls'>,
 *   loadContext: (orgId: string, req: ControlRequest) => Promise<Context>,
 *   projectEntries: (controls: ControlsRow, context: Context) => FrameworkEntry[],
 *   afterUpdate: (orgId: string, actorId: string | null, applied: Record<string, boolean> | null) => void,
 * }} deps
 */
function createFrameworkControls({ complianceStore, loadContext, projectEntries, afterUpdate }) {
    /** @param {string} orgId @param {ControlRequest} req @param {boolean} canManage */
    async function getControls(orgId, req, canManage) {
        const [context, controls] = await Promise.all([loadContext(orgId, req), complianceStore.getControls(orgId)]);
        return controlsResponse(orgId, controls, projectEntries(controls, context), canManage);
    }

    /**
     * @param {string} orgId
     * @param {ControlRequest} req
     * @param {ControlPatch} patch
     * @param {string | null} actorId
     * @param {{legacy?: boolean}} [options]
     */
    async function updateControls(orgId, req, patch, actorId, { legacy = false } = {}) {
        const context = await loadContext(orgId, req);
        /** @type {Record<string, boolean> | null} */
        let applied = null;
        const saved = await complianceStore.updateControls(orgId, actorId, current => {
            const entries = projectEntries(current, context);
            const response = controlsResponse(orgId, current, entries, true);
            if (patch.revision !== undefined && patch.revision !== response.revision) {
                throw new HttpError(409, 'controls_conflict', 'Compliance settings changed. Reload them before saving.');
            }
            const enabled = patch.enabled ?? current.enabled;
            const byId = new Map(entries.map(fw => [fw.id, fw]));
            const selection = { choices: { ...current.choices }, draftChoices: { ...current.draft_choices }, changed: {} };
            applyFrameworkChoices(byId, patch.frameworks, selection, !current.enabled || !enabled, legacy);
            if (enabled && !current.enabled) publishDraftChoices(byId, selection);
            const { choices, draftChoices, changed } = selection;
            if (enabled === current.enabled && !Object.keys(changed).length) return null;
            applied = changed;
            return { enabled, changed, choices, draftChoices, scopeChanged: current.enabled || enabled };
        });
        afterUpdate(orgId, actorId, legacy && saved.enabled ? applied : null);
        return controlsResponse(orgId, saved, projectEntries(saved, context), true);
    }
    return { getControls, updateControls };
}

module.exports = { createFrameworkControls };
