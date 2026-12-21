// @typecheck
/**
 * App Studio builder tools — write-through persistence to studio_apps
 * (persistDraft, the CAS seam every mutating tool ends in) and app_finalize
 * (validate-then-save).
 */

'use strict';

const { LIMITS } = require('../componentSpecs');
const { canonicalizeAppDefinition } = require('../canonicalize');
const { validateAppDefinition } = require('../validate');
const ops = require('../definitionOps');
const { ensureAppName } = require('./appNaming');
const { proposalSave } = require('../code/visualDraft.mts');
const { fallback } = require('../../utils/bestEffort');

/**
 * The default "Home" screen a new app starts with, still empty while the
 * build put its screens beside it: dropped at finalize (homeScreenId moves
 * to the first real screen). Measured 2026-09-14 — every playbook app opened
 * on a blank Home. Returns the screen it removed, or null.
 */
function dropEmptyDefaultHome(def) {
    const screens = Array.isArray(def?.screens) ? def.screens : [];
    if (screens.length < 2) return { def, removed: null };
    const home = screens.find((s) => s && String(s.name || '').trim().toLowerCase() === 'home'
        && (s.sections || []).every((sec) => !sec || !Array.isArray(sec.children) || sec.children.length === 0));
    if (!home) return { def, removed: null };
    // Nothing may point at it (a navigate action would dangle).
    const referenced = JSON.stringify(def.actions || {}).includes(`"${home.id}"`);
    if (referenced) return { def, removed: null };
    return { def: ops.removeScreen(def, home.id), removed: home };
}

// ── Finalize ─────────────────────────────────────────────────────────

/**
 * What finalize does to a definition besides saving it: name it when it is untitled, drop the
 * empty default Home, canonicalize. On `draftWrap` (the naming reads its brief and tables).
 * @param {import('../builderTools').BuilderDraft} draftWrap
 */
function finalizeShape(draftWrap) {
    const namedHint = ensureAppName(draftWrap);
    const dropped = dropEmptyDefaultHome(draftWrap.def);
    draftWrap.def = canonicalizeAppDefinition(dropped.def).def;
    return { namedHint, removed: dropped.removed };
}

/**
 * Finalize's rebase on a newer version: the turn's own unsaved operations again (`rebase`), then
 * finalize's own shaping, and the newer definition must pass the same checks.
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @param {PersistRebase | null} rebase
 * @param {(def: Record<string, unknown>) => { ok: boolean }} check
 * @returns {PersistRebase}
 */
function finalizeRebase(draftWrap, rebase, check) {
    return async (serverDef) => {
        const replayed = rebase ? await rebase(serverDef) : { def: serverDef };
        if ('error' in replayed) return replayed;
        const shaped = /** @type {import('../builderTools').BuilderDraft} */ ({ ...draftWrap, def: replayed.def });
        finalizeShape(shaped);
        if (!check(shaped.def).ok) return { error: 'the newer version does not pass the checks a finished app needs' };
        return { def: shaped.def, ...('idsChanged' in replayed && replayed.idsChanged ? { idsChanged: true } : {}) };
    };
}

/**
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @param {{ rebase?: PersistRebase | null }} [opts]  the turn's rebase (the dispatcher passes it)
 */
async function applyFinalize(draftWrap, { rebase = null } = {}) {
    // A draft the model never named is named here, from the brief the route
    // stored on the wrap (_turnMessage), the tables or the screens — before
    // the row is saved under "Untitled app" for good. Both finalize paths
    // (the model's own app_finalize and the route's auto-finalize net) come
    // through this function, so the net has one place. Silent when the model
    // did its job; a hint on the result when it did not.
    // Re-canonicalize defensively (the draft should already be canonical).
    const { namedHint, removed } = finalizeShape(draftWrap);
    const def = draftWrap.def;

    // Best-effort owned-automations check so a wired automationId the owner does
    // not actually have blocks finalize with a precise, fixable error. The same
    // lookup as the publication gate (stored status included); an automation that
    // is not active yet is reported as a warning here and blocks only publishing.
    const { loadOwnedAutomations, inactiveAutomationsAsWarnings } = require('../ownedAutomations.mts');
    let ownedAutomations;
    try {
        ownedAutomations = await loadOwnedAutomations(draftWrap.userId);
    } catch (_) { ownedAutomations = undefined; }

    // Data-reference cross-checks: the route loads the app's data model +
    // dataset ids onto the draftWrap each turn (read-only). When it did, a
    // binding/step referencing a nonexistent table/dataset/field blocks
    // finalize; when it did not (dataModel === undefined) the checks are
    // skipped — validate.js's opts contract.
    // The owner's Studio datatables, via the same helper as the publication gate: without that
    // list a `source.datatableId` that points nowhere is only a warning here, and the AI builder
    // is exactly the path that can make up such an id.
    const datatables = draftWrap._ownerDatatables || await require('../datatableSource').listOwnerDatatableIds(draftWrap.userId);
    const check = (/** @type {Record<string, unknown>} */ d) => inactiveAutomationsAsWarnings(validateAppDefinition(d, {
        ownedAutomations,
        dataModel: draftWrap.dataModel,
        datasets: draftWrap.datasetIds,
        datatables,
        layoutHygiene: true,
    }));
    const validation = check(def);
    if (!validation.ok) {
        return {
            error: 'Cannot finalize: the definition has validation errors. Fix every error below, then call app_finalize again.',
            validation: { errors: validation.errors, warnings: validation.warnings },
        };
    }
    const persisted = await persistDraft(draftWrap, { finalize: true, rebase: finalizeRebase(draftWrap, rebase, check) });
    if (persisted.error) return persisted;
    draftWrap.finalized = true;
    return finalizedResult(draftWrap, { namedHint, removed, persisted, warnings: validation.warnings });
}

/**
 * What a finalize that saved answers, read from the definition as saved (a rebase may have changed it).
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @param {{ namedHint: string | null, removed: { id: string } | null, persisted: Record<string, unknown>, warnings: unknown[] }} done
 */
function finalizedResult(draftWrap, { namedHint, removed, persisted, warnings }) {
    const saved = draftWrap.def;
    const opensOn = (saved.screens || []).find((s) => s.id === saved.homeScreenId)?.name || saved.screens?.[0]?.name;
    const hints = [
        ...(namedHint ? [namedHint] : []),
        ...(removed ? [`The empty default "Home" screen (${removed.id}) was removed — the app opens on "${opensOn}".`] : []),
        ...require('./definitionRebase.mts').rebaseHints(persisted),
    ];
    return {
        finalized: true,
        appId: draftWrap.appId,
        version: draftWrap.version,
        name: saved.meta?.name || 'Untitled app',
        ...(warnings.length ? { warnings } : {}),
        ...(hints.length ? { _hints: hints } : {}),
    };
}

// ── Persistence ──────────────────────────────────────────────────────

const CONFLICT_ERROR = 'Someone else saved this app at the same time (version conflict). Close other editor tabs for this app and try again.';

/**
 * The sentence a save that stopped on a newer version answers: the newer version is kept and
 * this change is not in it, with the reason when there is one.
 * @param {string | null} reason
 */
function stoppedSentence(reason) {
    return `This app was saved somewhere else while this change was being made. That newer version is kept and this change is not in it${reason ? ` (${reason})` : ''}. Look at the app as it is now, then ask for the change again.`;
}

/**
 * The draft takes the newer definition and version the store answered: nothing of its own is
 * left unsaved after that.
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @param {{ definition: Record<string, unknown>, currentVersion: number }} newer
 */
function adoptNewer(draftWrap, newer) {
    draftWrap.def = /** @type {import('../builderTools').AppDef} */ (newer.definition);
    draftWrap.version = newer.currentVersion;
    require('./definitionRebase.mts').clearUnsavedOps(draftWrap);
}

/**
 * Org backfill — same trick as automation/builderTools.persistDraft: a row created with
 * organization_id NULL would bypass org-scoped gates later. Best-effort; null when the user has
 * no org.
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @returns {Promise<string | null>}
 */
async function ownerOrgId(draftWrap) {
    if (draftWrap.orgId || !draftWrap.userId) return draftWrap.orgId || null;
    try {
        const u = await require('../../stores/userStore').getUser(draftWrap.userId);
        const orgId = u?.organizationId || null;
        if (orgId) draftWrap.orgId = orgId; // memoize
        return orgId;
    } catch (err) {
        fallback('appStudio/builderTools/persistence:persistDraft', err);
        return null;
    }
}

/**
 * The first save of a new draft creates the row (name from meta, org backfilled from the user
 * record when the session didn't carry one).
 * @param {import('../builderTools').BuilderDraft} draftWrap
 */
async function createDraftRow(draftWrap) {
    const studioAppStore = require('../../stores/studioAppStore');
    const def = draftWrap.def;
    const orgId = await ownerOrgId(draftWrap);
    const definition = await require('../defaultAppFormat').withDefaultAppFormat(def);
    const row = await studioAppStore.createStudioApp({
        userId: draftWrap.userId,
        organizationId: orgId,
        name: def?.meta?.name || 'Untitled app',
        description: def?.meta?.description || '',
        icon: def?.meta?.icon || null,
        definition,
    });
    draftWrap.def = definition;
    draftWrap.appId = row.id;
    draftWrap.version = row.definitionVersion;
    require('./definitionRebase.mts').clearUnsavedOps(draftWrap);
    return { ok: true, appId: row.id, version: row.definitionVersion, created: true };
}

/**
 * One write of the definition against `expectedVersion`. The owner's turn saves the whole
 * document; a builder's turn (the draft carries `partSaves`) saves part by part as that builder,
 * so what only the owner may change waits for the owner, and answers the definition it stored.
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @param {Record<string, unknown>} def
 * @param {number | null} expectedVersion
 * @param {import('../../stores/studioAppCode/visualRevision.mts').ProposalGuard} [proposal]
 * @returns {Promise<{ ok?: boolean, version?: number, notFound?: boolean, conflict?: boolean, currentVersion?: number, definition?: Record<string, unknown>, refused?: { error: string } }>}
 */
async function writeDefinition(draftWrap, def, expectedVersion, proposal) {
    if (draftWrap.partSaves) {
        const out = await draftWrap.partSaves.saveDefinition(draftWrap, def, expectedVersion);
        return { ...out, definition: /** @type {Record<string, unknown> | undefined} */ (out.definition) };
    }
    const opts = proposal ? { expectedVersion, proposal, origin: /** @type {const} */ ('ai') } : { expectedVersion };
    return require('../../stores/studioAppStore').saveDefinition(draftWrap.appId, draftWrap.userId, def, opts);
}

/**
 * A save that found a newer version (`conflict`): rebase onto it and save that, once. The
 * answer is the store's result with the definition it saved and what the rebase did, or the
 * tool result of a save that stopped (the draft then holds the newer version).
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @param {{ definition?: Record<string, unknown>, currentVersion: number }} conflict
 * @param {PersistRebase | null} rebase
 * @returns {Promise<{ res: { ok?: boolean, version?: number, notFound?: boolean, conflict?: boolean, definition?: Record<string, unknown>, refused?: { error: string } }, def: Record<string, unknown>, note: Record<string, true> } | { stopped: { error: string, stopped: true } }>}
 */
async function saveRebased(draftWrap, conflict, rebase) {
    const studioAppStore = require('../../stores/studioAppStore');
    const newer = {
        definition: conflict.definition || (await studioAppStore.getStudioApp(draftWrap.appId))?.definition || {},
        currentVersion: conflict.currentVersion,
    };
    const outcome = rebase ? await rebase(structuredClone(newer.definition)) : { error: '' };
    if ('error' in outcome) {
        adoptNewer(draftWrap, newer);
        return { stopped: { error: stoppedSentence(outcome.error || null), stopped: true } };
    }
    // Nothing of the draft's own to apply again: the newer version is the draft now.
    if ('unchanged' in outcome && outcome.unchanged) {
        adoptNewer(draftWrap, newer);
        return { res: { ok: true, version: newer.currentVersion }, def: newer.definition, note: { adopted: true } };
    }
    await require('../code/reactBlockBuild.mts').buildReactBlocks(outcome.def);
    const res = await writeDefinition(draftWrap, outcome.def, newer.currentVersion);
    if (res.conflict) {
        adoptNewer(draftWrap, /** @type {{ definition: Record<string, unknown>, currentVersion: number }} */ (res));
        return { stopped: { error: stoppedSentence('it changed again while this change was applied to it'), stopped: true } };
    }
    return { res, def: outcome.def, note: { rebased: true, ...('idsChanged' in outcome && outcome.idsChanged ? { idsChanged: true } : {}) } };
}

/**
 * Write the draft through to studio_apps: the first save creates the row, every later one is a
 * CAS save against the tracked version. Never throws for expected failure modes.
 *
 * A save that lost the race (someone or something saved the app in between) REBASES, the rule
 * the data model save follows too (dataToolsShared.persistDataModel): `rebase(newerDef)` applies
 * this draft's own named operations again on the newer definition, and that is saved against the
 * newer version, once. The builder's dispatcher passes the replay of the turn's unsaved calls
 * (definitionRebase.mts); a rebase with nothing to apply adopts the newer version as it is. When
 * the rebase stops (an operation does not fit the newer version), when there is none, or when the retry loses
 * the race again, nothing is overwritten: the draft holds the newer version and the answer says
 * so ({ error, stopped: true }). The answer of a save that rebased carries `rebased` (and
 * `idsChanged`) or `adopted`.
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @param {{ finalize?: boolean, rebase?: PersistRebase | null, proposal?: import('../../stores/studioAppCode/visualRevision.mts').ProposalGuard }} [opts]
 * @returns {Promise<PersistResult>}
 */
async function persistDraft(draftWrap, { finalize = false, rebase = null, proposal } = {}) {
    void finalize; // studio_apps has no draft flag — finalize is validate-then-save.
    try {
        const deferred = proposalSave(draftWrap, proposal);
        if (deferred) return deferred;
        // Any tool can write a node's props: every React block is built by the server again
        // (the compile is cached by source), so a `compiled` a tool call made up is never stored.
        await require('../code/reactBlockBuild.mts').buildReactBlocks(draftWrap.def);
        if (!draftWrap.appId) return await createDraftRow(draftWrap);

        let res = await writeDefinition(draftWrap, draftWrap.def, draftWrap.version ?? null, proposal);
        let saved = draftWrap.def;
        /** @type {Record<string, true>} */
        let note = {};
        if (res.conflict) {
            if (proposal) return { error: CONFLICT_ERROR, stopped: true };
            const rebased = await saveRebased(draftWrap, { definition: res.definition, currentVersion: Number(res.currentVersion) }, rebase);
            if ('stopped' in rebased) return rebased.stopped;
            ({ res, def: saved, note } = rebased);
        }
        if (res.refused) return { error: `Could not save the draft: ${res.refused.error}` };
        // A builder's save stores what they may change and holds the rest for the owner: the draft takes what is stored.
        if (res.ok) return await adoptSaved(draftWrap, /** @type {Record<string, unknown>} */ (res.definition ?? saved), /** @type {number} */ (res.version), note);
        if (res.notFound) {
            return { error: 'This app no longer exists — it may have been deleted in another tab. Start a new app.' };
        }
        return { error: CONFLICT_ERROR };
    } catch (e) {
        return saveProblem(e);
    }
}

/** @param {Error & { code?: string }} e */
function saveProblem(e) {
    if (e && e.code === 'definition_too_large') {
        return { error: `The app definition exceeds the ${LIMITS.MAX_DEFINITION_BYTES}-byte limit — trim large static values (bind data from automations instead of inlining it).` };
    }
    return { error: `Could not save the draft: ${e.message}` };
}

/**
 * A save that landed: the draft holds what was saved, at its version, with nothing left unsaved.
 * @param {import('../builderTools').BuilderDraft} draftWrap
 * @param {Record<string, unknown>} saved
 * @param {number} version
 * @param {Record<string, true>} note
 */
async function adoptSaved(draftWrap, saved, version, note) {
    draftWrap.def = /** @type {import('../builderTools').AppDef} */ (saved);
    draftWrap.version = version;
    require('./definitionRebase.mts').clearUnsavedOps(draftWrap);
    await syncCardMeta(draftWrap);
    return { ok: true, appId: draftWrap.appId, version, ...note };
}

/**
 * Keep the list-card columns (name/description/icon) in step with the
 * definition's meta after app_set_meta. Best-effort — a failed card sync never
 * fails the save. A draft loaded from an app carries the meta it started from
 * (`_syncedMetaKey`, ./cardMeta.mts): the card is written only when the draft's
 * meta changed after that, so a name read before a rename is never written back.
 */
async function syncCardMeta(draftWrap) {
    const meta = draftWrap.def?.meta;
    // The app's name and icon are the owner's settings: a builder's turn never renames the card.
    if (!meta || draftWrap.partSaves) return;
    const key = require('./cardMeta.mts').cardMetaKey(meta);
    if (draftWrap._syncedMetaKey === key) return;
    try {
        const studioAppStore = require('../../stores/studioAppStore');
        await studioAppStore.updateStudioApp(draftWrap.appId, {
            name: meta.name || 'Untitled app',
            description: meta.description || '',
            icon: meta.icon || null,
        }, draftWrap.userId);
        draftWrap._syncedMetaKey = key;
    } catch (err) { fallback('appStudio/builderTools/persistence:syncCardMeta', err); /* card meta is cosmetic */ }
}

module.exports = {
    dropEmptyDefaultHome,
    applyFinalize,
    persistDraft,
};

/**
 * A save's rebase: this draft's own named operations applied again on the newer definition the
 * save found (a copy, the rebase may change it). Answers the definition to save, `unchanged`
 * when there is nothing to apply, or why it stopped (definitionRebase.mts RebaseOutcome).
 * @typedef {(newerDef: Record<string, unknown>) => Promise<import('./definitionRebase.mts').RebaseOutcome>} PersistRebase
 */

/**
 * What a save answers: it landed (`ok`, the version; `created`, `rebased`, `idsChanged` or
 * `adopted` say how), or why not (`error`; `stopped` when the newer version was kept).
 * @typedef {{ ok?: boolean, appId?: string | null, version?: number, created?: boolean, staged?: true, rebased?: true, idsChanged?: true, adopted?: true, error?: string, stopped?: true }} PersistResult
 */
