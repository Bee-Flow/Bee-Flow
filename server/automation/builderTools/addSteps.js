// @typecheck
/**
 * Builder tools — builder_add_steps: the batch append with $tempId
 * cross-references. Every entry runs through the SAME per-type builders as
 * the single-step tools. Entries apply IN ORDER and the built prefix stays:
 * a failing entry i is rolled back alone, 0..i-1 keep their ids, and a
 * resend never builds an entry twice (per-turn handle map + fingerprints on
 * draftWrap). Required from within automation/builderTools/ and the
 * ../builderTools facade.
 */

const { findStepAnywhere, lastStepId } = require('./draftGraph');
const {
    applyAddAction, applyAddArrayOp, PARSE_JSON_RETIRED_MSG, ADD_FOR_TYPE, findDuplicateAction,
} = require('./stepBuilders');
const { applyAddCallLayer } = require('./layers');
const { validateAndFixBindings } = require('./bindings');
const { canonicalJson } = require('../../utils/stableJson');
const {
    junkEntriesError, validateEntries, evictRemoved, buildFailure, missingRefMessage, resolveWires,
} = require('./addStepsSupport');
const { rewriteTempRefs } = require('./tempRefs');

// Stamped on every $handle failure. Without its own hint, applyToolCall's
// generic matcher saw the word "refers" and labelled these "invalid input
// binding — fix the path/value", sending the model off to rewrite bindings
// that were fine. Measured twice in one build before it recovered on its own.
const TEMP_REF_HINT = 'Reject reason: a $tempId handle did not resolve. Fix the handle or the tempId it should point at and resend the batch — the bindings themselves were not the problem.';

// The three keys an entry itself has. Anything else beside `spec` is a step
// field that belongs INSIDE spec. Measured with the fast local model: told
// "source is required", it answered by adding `source` NEXT TO spec — and
// resent that byte-identical batch three rounds running, because the same
// message came back each time. The schema already says "never at the entry
// level"; a parser that quietly moves the field is what ends the loop.
const ENTRY_KEYS = new Set(['tempId', 'type', 'spec']);

// Type names the model reaches for that are not ours. `action` is what the
// live tool_draft scanner already maps; the others were seen in traces.
const TYPE_ALIASES = Object.freeze({
    action: 'integration_action', integration: 'integration_action', tool: 'integration_action',
    ai: 'ai_step', llm: 'ai_step',
    extraction: 'data_extraction', extract: 'data_extraction', data_extract: 'data_extraction',
    http: 'http_request', notify: 'notification', document: 'generate_document',
    // The other document step, by the words a model reaches for. `document`
    // above stays pointed at generate_document: it has been that since the
    // type existed, and re-aiming an alias would silently change what an
    // existing brief builds.
    fill: 'fill_document', invoice: 'fill_document', template_document: 'fill_document',
    // The presentation pair, by the words a model reaches for.
    deck: 'presentation', pptx: 'presentation', powerpoint: 'presentation', slides: 'presentation',
    dia: 'slide',
});

// The datatable evidence a typeless entry can carry: an addressing field, or
// an op the datatable step knows — canonical, or one of the aliases
// builder_add_datatable accepts (append/insert/upsert/list/query). The alias
// table lives in ./datatableRefs, which is being added beside this file;
// until it lands the aliases are simply not evidence, and a typeless
// `{op:"append"}` stays what it was — an entry the loop rejects for its
// missing type — rather than a boot failure.
const { DATATABLE_OPS } = require('../validate/constants');
const { DATATABLE_OP_ALIASES } = require('./datatableRefs');

// What a missing `type` can be read from without guessing. `prompt` is NOT
// evidence: ai_step, approval and form_page all take one.
function inferEntryType(spec) {
    if (!spec || typeof spec !== 'object') return null;
    if (typeof spec.tool === 'string' && spec.tool) return 'integration_action';
    if (spec.source !== undefined && Array.isArray(spec.fields)) return 'data_extraction';
    // Measured with the fast local model on the invoice brief: the save step
    // arrived as {op:"add_row", datatableId:…, values:…} with no type, and
    // the batch refused it three rounds running. Nothing but a datatable
    // step carries datatableId/datatableKey, and no array_op op collides
    // with the datatable op names.
    if (spec.datatableId !== undefined || spec.datatableKey !== undefined
        || (typeof spec.op === 'string' && (DATATABLE_OPS.has(spec.op) || Object.hasOwn(DATATABLE_OP_ALIASES, spec.op)))) {
        return 'datatable';
    }
    return null;
}

/**
 * One batch entry in the shape the loop below expects, repaired where the
 * repair is unambiguous: stray step fields hoisted into spec (spec's own
 * value wins when both exist), a type alias resolved, an absent type read
 * off the spec. Every repair is written to `notes` so the model sees, in the
 * success result, what it should have sent — the shape is corrected, the
 * habit is corrected by the note.
 * @param {string[]} notes
 */
function normaliseEntry(raw, i, notes) {
    const e = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? { ...raw } : {};
    const stray = Object.keys(e).filter(k => !ENTRY_KEYS.has(k));
    if (stray.length) {
        const spec = (e.spec && typeof e.spec === 'object' && !Array.isArray(e.spec)) ? { ...e.spec } : {};
        /** @type {string[]} */
        const moved = [];
        /** @type {string[]} */
        const shadowed = [];
        for (const k of stray) {
            if (k in spec) shadowed.push(k);
            else { spec[k] = e[k]; moved.push(k); }
            delete e[k];
        }
        e.spec = spec;
        /** @type {string[]} */
        const parts = [];
        if (moved.length) parts.push(`${moved.map(k => `"${k}"`).join(', ')} ${moved.length > 1 ? 'were' : 'was'} placed next to spec — moved inside it`);
        if (shadowed.length) parts.push(`${shadowed.map(k => `"${k}"`).join(', ')} appeared both next to and inside spec — spec's value kept`);
        notes.push(`steps[${i}]: ${parts.join('; ')}. Every step field belongs INSIDE spec; only tempId and type sit beside it.`);
    }
    if (typeof e.type === 'string' && !Object.hasOwn(ADD_FOR_TYPE, e.type) && e.type !== 'array_op' && Object.hasOwn(TYPE_ALIASES, e.type)) {
        notes.push(`steps[${i}]: type "${e.type}" read as "${TYPE_ALIASES[e.type]}".`);
        e.type = TYPE_ALIASES[e.type];
    }
    if (!e.type) {
        const inferred = inferEntryType(e.spec);
        if (inferred) {
            notes.push(`steps[${i}]: had no type — read as "${inferred}" from its spec. Always send type explicitly.`);
            e.type = inferred;
        }
    }
    return e;
}

// ── Per-turn memory of what a batch built ───────────────────────────
//
// Measured 2026-09-12/13 with the fast local model: a batch of four whose
// entry 1 was refused came back byte-identical three rounds running. Under
// all-or-nothing that resend was the ONLY move that could succeed once the
// entry was fixed — and it was also what built the same list step twice
// when the model fixed entry 1 but kept entry 0 in the call. So the built
// prefix stays, and the three maps below make the resend harmless:
//   _tempIds        tempId → minted id, so steps.$list of a built entry
//                   still resolves on the next call of the turn;
//   _builtThisTurn  fingerprint → {id}, so an entry that was built is
//                   reported back, not built again;
//   _mintedThisTurn ids this turn minted, so an integration_action whose
//                   spec drifted (a bare literal instead of a binding) but
//                   whose tool+inputs equal a step minted this turn is the
//                   same no-op — while the single-step tool keeps refusing a
//                   duplicate, because there nothing says "resend".
// The route builds a fresh draftWrap per turn (builderDraft.js) and the MCP
// surface per call, so the handles live exactly as long as the schema says.
//   _rawEntryByHandle tempId → the entry AS SENT that minted it, so a
//                   byte-identical resend of an entry the server repaired
//                   on dispatch (rung 2 of the ladder) is still recognised
//                   as a resend — its fingerprint is of the patched spec.
function turnState(draftWrap) {
    const w = draftWrap && typeof draftWrap === 'object' ? draftWrap : {};
    if (!w._tempIds || typeof w._tempIds !== 'object') w._tempIds = Object.create(null);
    if (!(w._builtThisTurn instanceof Map)) w._builtThisTurn = new Map();
    if (!(w._mintedThisTurn instanceof Set)) w._mintedThisTurn = new Set();
    if (!w._rawEntryByHandle || typeof w._rawEntryByHandle !== 'object') w._rawEntryByHandle = Object.create(null);
    return w;
}

// What makes two entries "the same step": type + the spec as it is about
// to be built (handles already rewritten to real ids) + where it lands —
// the explicit afterStepId, else the entry that landed before it — minus
// its label. Key order does not count (canonicalJson). Measured 2026-09-13:
// with the anchor stripped, a second wait{seconds:30} after a later poll,
// and a second 'Done' notification on the other branch tail, matched the
// first copy's fingerprint inside ONE call and came back `reused:true` —
// the automation ran its polls back to back while the result listed both
// entries as added. A byte-identical resend of a built prefix still
// matches entry for entry, because reuse() below walks the same anchor
// chain the first build did.
function fingerprintOf(type, spec, anchor) {
    const { label, afterStepId, ...rest } = spec || {};
    void label; void afterStepId;
    return `${type}\n${anchor || ''}\n${canonicalJson(rest)}`;
}

// The inputs as applyAddAction will store them: a bare value is wrapped as
// a literal there (canonicalizeInputs), so a resend that dropped the
// {kind:"literal"} envelope must compare equal to the step it built.
function comparableInputs(graph, inputs) {
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return null;
    if (!Object.keys(inputs).length) return null;
    try {
        const fixed = validateAndFixBindings(inputs, graph);
        return fixed.error ? inputs : fixed.inputs;
    } catch (_) { return inputs; }
}

/** Run the builder for one entry; a thrown error becomes { error }. */
function dispatchEntry(e, spec, { graph, draft, scope, draftWrap }) {
let res;
try {
    if (e.type === 'integration_action') res = applyAddAction(graph, spec, draftWrap);
    else if (e.type === 'call_layer') res = applyAddCallLayer(draft, spec, { graph, scope });
    else if (e.type === 'array_op') res = applyAddArrayOp(graph, spec, draftWrap);
    // draftWrap flows to every builder: the gates read it, and every
    // binding check reads the shapes a dry run left on it.
    else res = ADD_FOR_TYPE[e.type](graph, spec, draftWrap);
} catch (err) { res = { error: /** @type {Error} */ (err).message }; }
    return res;
}

/**
 * builder_add_steps — append several steps in ONE call. Each entry is
 * {tempId?, type, spec} where `spec` is exactly the matching builder_add_<type>
 * args. Entries apply in order through the SAME per-type builders as the
 * single-step tools (inheriting every validation, binding fix-up, inspect
 * gate and edge auto-wiring); an entry without afterStepId chains after the
 * previous entry. Batch-level pre-validation (handle grammar, types, spec
 * shape) applies nothing. From then on each entry is snapshotted and rolled
 * back ALONE on failure: the result names the failing index, lists what was
 * built (`added`, same key as success), and carries `resendAs` — the failing
 * entry with real ids and its anchor — so the model resends from that index
 * (gate rejections keep their inlined `toolSchema` so the retry costs one
 * round). Entries already built this turn come back `reused:true`.
 * @param {*} graph @param {Builder.Args} args @param {{ draft?: DraftGraph, scope?: string | null, sent?: Builder.Args | null }} [opts] @param {import('./pendingDatatables').DraftWrap} [draftWrap]
 */
function applyAddSteps(graph, args, { draft, scope = null, sent = null } = {}, draftWrap) {
    const rawEntries = Array.isArray(args?.steps) ? args.steps : null;
    if (!rawEntries || !rawEntries.length) return { error: 'steps must be a non-empty array of { tempId?, type, spec }.' };
    // The entries as the MODEL sent them. On a rung-2 resend applyToolCall
    // dispatches the patched args, so `rawEntries` carries the repair and
    // `sent` is what the model will send again when it repeats itself.
    const sentEntries = Array.isArray(sent?.steps) && sent.steps.length === rawEntries.length ? sent.steps : rawEntries;
    if (rawEntries.length > 20) return { error: 'steps: max 20 entries per call — split the build into two calls, with fresh tempIds in the second (a handle names ONE step for the whole turn).' };

    // An entry that is not an object at all. The normaliser turns one into
    // `{}` and the batch then fails on the FIRST entry with no type, which
    // sends the model back to redesign a step that was fine. Measured
    // 2026-09-16: a batch arrived as
    // [{…}, {spec, label}, "$filter_files", "array_op", "},{spec:{op:"] —
    // one entry's tempId, type and the JSON between them, each as a bare
    // array element. Nothing there is a step; the call was mangled in
    // transit, and that is what the model has to be told.
    const junkErr = junkEntriesError(rawEntries);
    if (junkErr) return junkErr;

    // Repairs ride on the result as warnings — on a partial failure too, so
    // the model sees what happened to the entries that did land.
    /** @type {string[]} */
    const notes = [];
    // A step field at the ROOT of the call (`{steps:[…], type:"integration_action"}`,
    // measured 2026-09-16) belongs to an entry. It is ignored either way; said
    // once, the next batch does not carry it.
    const strayRoot = Object.keys(args || {}).filter(k => k !== 'steps' && k !== 'scope'); // scope names the flowlet and was used
    if (strayRoot.length) {
        notes.push(`${strayRoot.map(k => `"${k}"`).join(', ')} sat at the root of the call and ${strayRoot.length > 1 ? 'were' : 'was'} ignored — the call takes only \`steps\`, and every step field belongs inside that entry's spec.`);
    }
    const entries = rawEntries.map((e, i) => normaliseEntry(e, i, notes));

    // Pre-validate every entry BEFORE mutating anything. A tempId that was
    // already used THIS TURN is not a collision (it is not a node id) — the
    // loop below decides whether it is a resend or a re-use with a new spec.
    const entryErr = validateEntries(graph, entries, rawEntries, { ADD_FOR_TYPE, PARSE_JSON_RETIRED_MSG });
    if (entryErr) return entryErr;
    const seen = new Set(entries.filter((e) => e.tempId !== undefined).map((e) => e.tempId));

    const turn = turnState(draftWrap);
    const added = [];
    let warnings = notes.length ? [...notes] : null;
    /**
     * @param {string} line
     */
    const note = (line) => { (warnings = warnings || []).push(line); };
    let lastAppliedId = null;

    evictRemoved(turn, graph, draft, note);

    // The call's handle map starts from what this turn already built, so a
    // resend from the failing index still resolves steps.$<built>.
    const idMap = Object.assign(Object.create(null), turn._tempIds);

    // "Already built this turn" is answered against what was built BEFORE
    // this call. A call can never be a resend of itself — only an earlier
    // call of the turn can. Measured: one call [wait 60s, notif, wait 60s,
    // notif] built 2 steps and mapped $w2 to $w1, and a condition whose
    // both branches ended in the same notification lost the else copy.
    // The turn-level maps are still written below, so a resend in a LATER
    // call still comes back `reused:true`.
    const builtBefore = new Map(turn._builtThisTurn);
    const mintedBefore = new Set(turn._mintedThisTurn);

    // The partial result. `added` is the SAME key as on success — entries
    // 0..i-1 as built — and `resendAs` is the one call that continues the
    // batch: the failing entry, handles already real ids, anchored after the
    // last entry that landed unless it named its own anchor.
    /**
     * @param {number} i
     * @param {string} error
     * @param {{ _fixHint: string; }} res
     */
    const fail = (i, spec, error, res) => buildFailure({ added, idMap, lastAppliedId, entries, rawEntries, warnings }, i, spec, error, res);

    // An entry this turn already built: reported, not dispatched.
    /**
     * @param {number} i
     * @param {string} type
     * @param {{ differs: boolean; }} [extra]
     */
    const reuse = (i, e, id, type, tool, extra) => {
        if (e.tempId) {
            const have = turn._tempIds[e.tempId];
            if (have && have !== id) {
                note(`steps[${i}] ($${e.tempId}): "$${e.tempId}" already names ${have} in this turn; this entry is the step built as ${id} — "$${e.tempId}" keeps pointing at ${have}.`);
            } else {
                turn._tempIds[e.tempId] = id;
                idMap[e.tempId] = id;
            }
        }
        added.push({
            ...(e.tempId ? { tempId: e.tempId } : {}),
            id, type,
            ...(tool ? { tool } : {}),
            reused: true,
            ...(extra || {}),
        });
        // A reused entry is the last one that landed in order: without this
        // a resend-the-whole-batch prefix left lastAppliedId null, the hint
        // read `chains after "null"`, resendAs carried no anchor, and the
        // entry after it took a different anchor on the resend than at first
        // build — measured: the add path stored afterStepId:"null" as a
        // dangling edge (edge.unknown_from), and an un-anchored resend
        // chained after whatever else the turn had appended.
        lastAppliedId = id;
    };

    for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const at = `steps[${i}]${e.tempId ? ` ($${e.tempId})` : ''}`;

        // Resolve $tempId references (inline paths + bare wiring fields).
        let missing = null;
        /** @type {{ t: string, real: string } | null} */ let bare = null;
        const spec = rewriteTempRefs(structuredClone(e.spec), idMap,
            (t) => { missing = missing || t; },
            (t, real) => { bare = bare || { t, real }; });
        if (bare) {
            return fail(i, spec, `${at}: "steps.${bare.t}" looks like tempId "${bare.t}" from this batch but is missing the $. Write steps.$${bare.t}… so it resolves — or use the minted id "${bare.real}". A bare tempId is stored verbatim and dangles.`, { _fixHint: TEMP_REF_HINT });
        }
        if (missing) return fail(i, spec, missingRefMessage(missing, entries, i, at, idMap), { _fixHint: TEMP_REF_HINT });
        const wireErr = resolveWires(spec, idMap, at);
        if (wireErr) return fail(i, spec, wireErr, { _fixHint: TEMP_REF_HINT });

        // Default chaining: no explicit anchor → appendAfter's layerAwareAnchor
        // targets the graph tail, which after entry i-1 IS entry i-1 — and,
        // unlike an explicit afterStepId, keeps the flowlet layer_output
        // splice intact (an explicit anchor deliberately skips that splice).
        delete spec.scope; // scope was resolved at dispatch; nested scopes are invalid

        // ── Already built this turn? Three ways to tell, in order. ──
        // spec.afterStepId is a real id here (resolveWire ran above).
        const fp = fingerprintOf(e.type, spec, spec.afterStepId || lastAppliedId);
        const prior = builtBefore.get(fp);
        if (prior) {
            reuse(i, e, prior.id, prior.type, prior.tool);
            note(`${at}: already built in this turn as ${prior.id} — not added twice.`);
            continue;
        }
        if (e.tempId && turn._tempIds[e.tempId]) {
            const id = turn._tempIds[e.tempId];
            const built = findStepAnywhere(graph, id)?.step;
            // A resend: the previous call was refused (a drifted resend of
            // the whole batch), or this is the very entry that minted the
            // handle, byte for byte — its fingerprint differs only because
            // the server patched it on dispatch (rung 2) and the model resent
            // its own version again.
            const sameEntryAgain = turn._rawEntryByHandle[e.tempId] === canonicalJson(sentEntries[i]);
            if (turn._lastRejected || sameEntryAgain) {
                // The handle is taken and the spec drifted. Skipped, never
                // refused: the entries after it may be the ones the resend
                // was for, and they keep resolving $handle.
                reuse(i, e, id, built?.type || e.type, built?.tool || null, { differs: true });
                note(`${at}: "$${e.tempId}" was already built as ${id} with a different spec; the built one was kept. Change it with builder_update_step({stepId:"${id}", patch:{…}}).`);
                continue;
            }
            // Measured shape: the previous batch SUCCEEDED, so nothing is
            // being resent — the model recycled a generic handle ("read",
            // "ai") for a different step in a later call of the same turn.
            // Skipping here built the earlier step into this chain and
            // dropped the new one; the graph finalised clean and read the
            // wrong list. Refused through the partial-result contract, with
            // resendAs already carrying a free handle.
            let fresh = `${e.tempId.slice(0, 23)}2`;
            for (let n = 3; (seen.has(fresh) || turn._tempIds[fresh]) && n < 100; n++) fresh = `${e.tempId.slice(0, 23)}${n}`;
            entries[i] = { ...e, tempId: fresh };
            return fail(i, spec,
                `${at}: tempId "${e.tempId}" already names ${id} (${built?.type || e.type}${built?.tool ? '/' + built.tool : ''}) in this turn and this entry is a different step. A handle names ONE step per turn — give this one a fresh tempId.`,
                { _fixHint: `Reject reason: tempId "${e.tempId}" is already bound this turn. Resend this entry as tempId "${fresh}" and write steps.$${fresh}… / "$${fresh}" in the entries after it; to change ${id} instead, call builder_update_step({stepId:"${id}", patch:{…}}).` });
        }
        if (e.type === 'integration_action' && typeof spec.tool === 'string' && spec.tool) {
            const cmp = comparableInputs(graph, spec.inputs);
            const dup = cmp ? findDuplicateAction(graph, spec.tool, cmp, { pagination: spec.pagination, anchorId: spec.afterStepId || lastAppliedId || (graph.trigger ? lastStepId(graph) : null) }) : null;
            if (dup && mintedBefore.has(dup.id)) {
                reuse(i, e, dup.id, 'integration_action', dup.tool);
                note(`${at}: ${spec.tool} with these inputs was already built in this turn as ${dup.id} — not added twice.`);
                continue;
            }
        }

        // ── Dispatch, with THIS entry's own snapshot. ──
        const snapSteps = structuredClone(graph.steps);
        const snapEdges = structuredClone(graph.edges);
        const res = dispatchEntry(e, spec, { graph, draft, scope, draftWrap });

        if (!res || res.error) {
            // Only this entry is undone. A builder that mutated before it
            // threw leaves nothing behind; entries 0..i-1 are untouched.
            graph.steps = snapSteps;
            graph.edges = snapEdges;
            return fail(i, spec, `${at}: ${res?.error || 'builder failed'}`, res);
        }
        const id = res.added.id;
        if (e.tempId) { idMap[e.tempId] = id; turn._tempIds[e.tempId] = id; turn._rawEntryByHandle[e.tempId] = canonicalJson(sentEntries[i]); }
        turn._mintedThisTurn.add(id);
        turn._builtThisTurn.set(fp, { id, tempId: e.tempId || null, type: res.added.type, tool: res.added.tool || null });
        lastAppliedId = id;
        if (res._warnings) (warnings = warnings || []).push(...res._warnings.map(w => `${at}: ${w}`));
        added.push({
            ...(e.tempId ? { tempId: e.tempId } : {}),
            id,
            type: res.added.type,
            ...(res.added.tool ? { tool: res.added.tool } : {}),
        });
    }
    return { added, idMap: { ...idMap }, ...(warnings ? { _warnings: warnings } : {}) };
}

module.exports = {
    applyAddSteps,
};

/** @typedef {import('./draftGraph').DraftGraph} DraftGraph */

/** @typedef {import('./addStepsSupport').BatchEntry} BatchEntry */

/** @typedef {import('./addStepsSupport').BatchSpec} BatchSpec */

/** @typedef {import('./addStepsSupport').TurnState} TurnState */

/** @typedef {import('./addStepsSupport').EntryResult} EntryResult */

/** @typedef {import('./refCheck').BuilderWrap & Partial<TurnState> & { _lastRejected?: unknown }} StepsWrap  the per-turn draft wrapper */

/** @typedef {EntryResult & { error?: string, added?: { id?: string, type?: string, tool?: string }, _warnings?: string[] }} StepResult  what one per-type builder answers */
