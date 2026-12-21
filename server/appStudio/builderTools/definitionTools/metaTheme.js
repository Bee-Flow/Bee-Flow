// @typecheck
/**
 * App Studio builder tools — the app as a WHOLE: its meta (name, description,
 * icon), its look (the classic theme knobs, the App Design v2 knobs and the
 * presets that materialize both) and how its screens are grouped in the nav.
 *
 * Every echo is read off draftWrap.def AFTER adoptCanonical has reassigned it,
 * so the model is told what was STORED rather than what it sent.
 */

'use strict';

const { THEME_SPEC, DESIGN_SPEC } = require('../../componentSpecs');
const { ALL_APP_DESIGN_PRESETS: APP_DESIGN_PRESETS, getAppDesignPreset } = require('../../appDesignPresets');
const ops = require('../../definitionOps');
const { menuReply } = require('../../builderPrompt/menuReadback.mts');
const { cleanAppFormat } = require('../../../shared/format/formatClean.mjs');
const { adoptCanonical } = require('../shared');
const { applyCssEdits, oversizeCssRefusal } = require('../customCssEdits.mts');

function applySetMeta(draftWrap, args) {
    /** @type {Record<string, string>} */
    const patch = {};
    for (const k of ['name', 'description', 'icon']) {
        if (typeof args?.[k] === 'string') patch[k] = args[k];
    }
    if (!Object.keys(patch).length && args?.format === undefined) {
        return { error: 'Pass at least one of: name, description, icon or format.' };
    }
    // The name and description the person chose stay, unless they ask for new ones (./cardMeta.mts).
    const kept = keepPersonMeta(draftWrap, patch);
    let next = ops.updateMeta(draftWrap.def, patch);
    if (args.format !== undefined) {
        const updated = patchFormat(next, args.format);
        if ('error' in updated) return updated;
        next = updated.definition;
    }
    // Echo the STORED meta, not the pre-canonicalize patch: a name over
    // MAX_NAME_LEN is truncated and a blank one becomes "Untitled app", and an
    // echo of the input would tell the model neither happened.
    const result = adoptCanonical(draftWrap, next, {});
    result.meta = { ...draftWrap.def.meta };
    if (args.format !== undefined) result.format = draftWrap.def.format ?? null;
    if (kept.length) {
        result._hints = [...(result._hints || []), `The app's ${kept.join(' and ')} stayed as the person chose: change them only when the person asks for it. Do not call app_set_meta for them again this turn.`];
    }
    return result;
}

/**
 * Drops the name and description from a chat turn's patch while the app has a name of its own
 * and the person did not ask for a new one; answers what was kept.
 * @param {import('../../builderTools').BuilderDraft & { _personMessage?: string | null }} draftWrap
 * @param {Record<string, string>} patch
 * @returns {string[]}
 */
function keepPersonMeta(draftWrap, patch) {
    const { metaWriteAllowed } = require('../cardMeta.mts');
    const current = draftWrap.def?.meta || {};
    if (metaWriteAllowed(current.name, draftWrap._personMessage)) return [];
    /** @type {string[]} */
    const kept = [];
    for (const k of ['name', 'description']) {
        if (k in patch && String(patch[k]).trim() !== String(current[k] ?? '').trim()) kept.push(k);
        delete patch[k];
    }
    return kept;
}

function patchFormat(definition, raw) {
    const next = { ...definition };
    if (raw === null) {
        delete next.format;
        return { definition: next };
    }
    /** @type {string[]} */
    const problems = [];
    const patch = cleanAppFormat(raw, (_code, path, message) => problems.push(`${path}: ${message}`));
    if (problems.length) return { error: problems.join(' ') };
    if (patch) next.format = { ...definition.format, ...patch };
    return { definition: next };
}

const PRESET_IDS = () => APP_DESIGN_PRESETS.map((p) => p.id).join(', ');

/** The explicit theme knobs of the call. An OPTIONAL colour clears with '' (the schema is string-typed, so null cannot travel); the canonicalizer then drops the key. */
function themeKnobs(args) {
    const patch = {};
    for (const k of Object.keys(THEME_SPEC)) {
        if (args?.[k] === undefined) continue;
        patch[k] = (THEME_SPEC[k].optional && args[k] === '') ? null : args[k];
    }
    return patch;
}

/** The explicit design knobs of the call (`preset` is provenance, set by the caller). */
function designKnobs(args) {
    const patch = {};
    for (const k of Object.keys(DESIGN_SPEC)) {
        if (k !== 'preset' && args?.[k] !== undefined) patch[k] = args[k];
    }
    return patch;
}

/**
 * The patches an app_set_theme call asks for, before the stylesheet: the preset's whole look
 * first, then the explicit knobs on top of it. `{ error }` for an unknown preset.
 */
function lookPatches(args) {
    const preset = typeof args?.preset === 'string' ? getAppDesignPreset(args.preset) : null;
    if (args?.preset !== undefined && !preset) {
        return { error: `Unknown preset ${JSON.stringify(args.preset)}. Legal: ${PRESET_IDS()}.` };
    }
    const knobs = designKnobs(args);
    const themePatch = { ...(preset ? preset.theme : {}), ...themeKnobs(args) };
    const designPatch = { ...(preset ? preset.design : {}), ...knobs };
    // Diverging from a preset makes the look the author's own.
    if (!preset && Object.keys(knobs).length) designPatch.preset = 'custom';
    let navPatch = preset ? { style: preset.navStyle } : null;
    if (args?.navStyle !== undefined) navPatch = { style: args.navStyle };
    return { themePatch, designPatch, navPatch, custom: !preset };
}

/**
 * The stylesheet part of the call, written into `designPatch`. Returns a refusal
 * ({ error, _fixHint }) or null when the call may go on.
 */
function stylesheetPatch(previousCss, args, designPatch, custom) {
    const edited = stylesheetEdits(previousCss, args);
    if (edited?.error) return edited;
    // Over the limit the sanitiser keeps nothing, so storing it would drop the WHOLE look, the
    // stylesheet already there included. Refuse the call instead: nothing changes.
    const tooLong = oversizeCssRefusal(edited ? edited.css : args?.customCss, typeof previousCss === 'string' && previousCss !== '');
    if (tooLong) return tooLong;
    if (edited) {
        designPatch.customCss = edited.css;
        if (custom) designPatch.preset = 'custom';
    }
    return null;
}

/**
 * Restyle the app: the five classic theme knobs, the App Design v2 knobs
 * (design.*), the nav style — or `preset`, which MATERIALIZES a whole look
 * (theme + design + navStyle) in one call. A preset plus explicit knobs is
 * legal and the explicit knobs win, so "cloud but red" is one call.
 */
function applySetTheme(draftWrap, args) {
    const patches = lookPatches(args);
    if (patches.error) return patches;
    const { themePatch, designPatch, navPatch, custom } = patches;

    const previousCss = draftWrap.def?.design?.customCss;
    const refusal = stylesheetPatch(previousCss, args, designPatch, custom);
    if (refusal) return refusal;

    if (!Object.keys(themePatch).length && !Object.keys(designPatch).length && !navPatch) {
        return { error: `Pass a preset (${PRESET_IDS()}), a theme knob (${Object.keys(THEME_SPEC).join(', ')}), a design knob (${Object.keys(DESIGN_SPEC).filter((k) => k !== 'preset').join(', ')}) or navStyle.` };
    }

    let next = draftWrap.def;
    if (Object.keys(themePatch).length) next = ops.updateTheme(next, themePatch);
    if (Object.keys(designPatch).length) next = ops.updateDesign(next, designPatch);
    if (navPatch) next = ops.updateNav(next, navPatch);

    const result = storedLook(draftWrap, adoptCanonical(draftWrap, next, {}));
    // A whole new stylesheet replaced one that was there: hand the old text back, so nothing the
    // caller had not read is lost without a trace (it can restore or merge from this).
    if (!result.error && args?.customCss !== undefined && replacedCss(previousCss, draftWrap.def.design?.customCss)) {
        result.previousCustomCss = previousCss;
    }
    return result;
}

/** The result with the look as it was STORED (theme, design, nav), read off the adopted draft. */
function storedLook(draftWrap, result) {
    result.theme = { ...draftWrap.def.theme };
    if (draftWrap.def.design) result.design = { ...draftWrap.def.design };
    if (draftWrap.def.nav) result.nav = menuReply(draftWrap.def.nav);
    return result;
}

/**
 * The stylesheet after app_set_theme's customCssEdits ({ css }), a refusal ({ error, _fixHint }),
 * or null when the call carries no edits.
 */
function stylesheetEdits(previousCss, args) {
    if (args?.customCssEdits === undefined) return null;
    if (args.customCss !== undefined) {
        return { error: 'Pass customCss (the whole stylesheet) or customCssEdits (changes to the stored one), not both.' };
    }
    const edited = applyCssEdits(previousCss, args.customCssEdits);
    return edited.error ? { error: edited.error, _fixHint: edited._fixHint } : { css: edited.css };
}

/** Did a stored stylesheet give way to a different text (or to none)? */
function replacedCss(previousCss, storedCss) {
    return typeof previousCss === 'string' && previousCss !== '' && storedCss !== previousCss;
}

/**
 * Group screens in the nav.
 *
 * The `mega` and `sidebar` styles show screens under labelled headings, and
 * until now nothing on this surface could write them: the editor has had a
 * NavGroups dialog since day one, but a builder could only choose the STYLE.
 * The result was an app whose nav read "Inzicht ▾ | Beheer ▾ | some loose
 * screen" — the ungrouped screen sitting beside the groups rather than in one.
 *
 * The whole list is replaced, not patched, because the invariants are
 * whole-list invariants: a screen belongs to exactly one group, and the group
 * order IS the nav order. A patch API would make "move this screen from A to
 * B" two calls with an illegal state in between.
 *
 * Everything else is the canonicalizer's job and is deliberately not repeated
 * here — it mints missing ids, trims labels, drops refs to screens that do not
 * exist, keeps the first of a duplicate, and drops groups left empty. Its
 * repairs come back as `_hints`, so a caller learns what happened rather than
 * silently getting something else.
 */
function applySetNavGroups(draftWrap, args) {
    const groups = args?.groups;
    if (groups === null) {
        const next = ops.updateNav(draftWrap.def, { groups: undefined });
        const cleared = next.nav ? { ...next.nav } : {};
        delete cleared.groups;
        const result = adoptCanonical(draftWrap, { ...next, nav: cleared }, {});
        result.nav = menuReply(draftWrap.def.nav);
        return result;
    }
    if (!Array.isArray(groups)) {
        return { error: 'Pass `groups`: an array of { label, screens[], id?, icon? } — or null to ungroup every screen.' };
    }
    // A screen the caller forgot is not an error, but it IS the mistake worth
    // naming: it stays in the nav, just loose beside the groups rather than in
    // one. Listing them is cheaper than the caller re-reading the draft.
    const grouped = new Set(groups.flatMap((g) => (Array.isArray(g?.screens) ? g.screens : [])));
    const loose = (draftWrap.def.screens || [])
        .filter((s) => s && s.showInNav !== false && !grouped.has(s.id))
        .map((s) => s.id);

    const next = ops.updateNav(draftWrap.def, { groups });
    const result = adoptCanonical(draftWrap, next, {});
    result.nav = menuReply(draftWrap.def.nav);
    if (loose.length) result.ungroupedScreens = loose;
    return result;
}

module.exports = {
    applySetMeta,
    applySetTheme,
    applySetNavGroups,
};
