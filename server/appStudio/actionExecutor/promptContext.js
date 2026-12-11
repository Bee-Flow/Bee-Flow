// @typecheck strict
/**
 * App Studio action executor — the live context of an AI step (moved verbatim from aiSteps.js):
 * `promptContext`, the one binding on a step that may read data, and the labelled `contextSources`,
 * each serialised under a cap that drops whole rows rather than cutting JSON.
 */

'use strict';

const { resolveBinding, writeViewer } = require('./shared');

// The prompt-context cap. Generous enough for a ticket thread, small enough that
// a stray `records` binding cannot push the model past its window.
const MAX_PROMPT_CONTEXT_CHARS = 8000;

/**
 * Serialize the context, dropping whole ROWS when it does not fit — never
 * cutting mid-JSON.
 *
 * `.slice()` on the serialized string was the bug: a 163-line purchase order
 * became eight-and-a-half rows and a dangling brace. The model was then asked to
 * match a drawing against an order it could not parse, and answered with the
 * empty fields that produced this whole investigation. A triage step fed the
 * same way reported "all 8 drawings must be opened" on a 163-line order — that
 * was the truncation counting, not a judgement.
 *
 * An array sheds rows from the END until it fits and says how many it dropped,
 * so the model knows its view is partial instead of guessing at a broken
 * string. Anything else still gets a hard cut: an object of unknown shape has
 * no natural unit to drop, and a cut object is at least visibly cut.
 */
/**
 * Drop whole rows until the JSON fits.
 *
 * Arrays shed from the end. An OBJECT — the shape a step result has, e.g. a
 * purchase order `{ordernummer, regels[], materialen[], …}` — sheds from its
 * longest array property instead, because that is where the weight is and the
 * scalar fields beside it are usually the most valuable part. Either way the
 * result parses, and says what it dropped.
 * @param {unknown[] | Record<string, unknown>} value
 * @returns {string}
 */
function shrinkToFit(value) {
    if (Array.isArray(value)) {
        for (let kept = value.length; kept > 0; kept -= Math.max(1, Math.floor(kept / 10))) {
            const out = JSON.stringify({
                rows: value.slice(0, kept),
                _afgekapt: `${value.length - kept} van ${value.length} rijen weggelaten`,
            });
            if (out.length <= MAX_PROMPT_CONTEXT_CHARS) return out;
        }
        return JSON.stringify({ rows: [], _afgekapt: `${value.length} rijen weggelaten: te groot voor de context` });
    }

    const arrayKeys = Object.keys(value)
        .filter((k) => Array.isArray(value[k]) && value[k].length)
        .sort((a, b) => JSON.stringify(value[b]).length - JSON.stringify(value[a]).length);

    /** @type {Record<string, string>} */
    const dropped = {};
    const shrunk = { ...value };
    for (const key of arrayKeys) {
        const rows = /** @type {unknown[]} */ (value[key]); // arrayKeys holds only the keys of non-empty arrays
        for (let kept = rows.length; kept >= 0; kept -= Math.max(1, Math.floor(kept / 10) || 1)) {
            shrunk[key] = rows.slice(0, kept);
            dropped[key] = `${rows.length - kept} van ${rows.length} weggelaten`;
            const out = JSON.stringify({ ...shrunk, _afgekapt: dropped });
            if (out.length <= MAX_PROMPT_CONTEXT_CHARS) return out;
            if (kept === 0) break;
        }
    }
    // Nothing left to shed — the scalars alone are too big. A visible cut of an
    // object with no rows in it beats a cut that looks like data.
    return JSON.stringify({ _afgekapt: 'context te groot' }).slice(0, MAX_PROMPT_CONTEXT_CHARS);
}

/**
 * The context as prompt text under MAX_PROMPT_CONTEXT_CHARS ('' when there is none).
 * @param {unknown} value
 * @returns {string}
 */
function serializePromptContext(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value.slice(0, MAX_PROMPT_CONTEXT_CHARS);
    // "Context:\n[]" is worse than no context header: it tells the model there
    // IS live data and that it is empty, which reads as "this ticket has no
    // messages" rather than "nothing was selected".
    if (Array.isArray(value) && value.length === 0) return '';
    try {
        const full = JSON.stringify(value);
        if (full.length <= MAX_PROMPT_CONTEXT_CHARS) return full;
        return shrinkToFit(/** @type {unknown[] | Record<string, unknown>} */ (value)); // not null or a string: an array or an object
    } catch {
        return '';
    }
}


/**
 * Resolve the extra, LABELLED context sources.
 *
 * promptContext is one binding, so a step could be given the conversation or
 * the order lines — never both. An AI draft that cannot see which lines are
 * still missing a material writes a polite nothing; the gap it should be asking
 * about is precisely the thing it was not shown. Each source keeps its label in
 * the prompt so the model reads two named tables rather than two anonymous
 * arrays, and each is capped on its own so one long table cannot crowd the
 * others out.
 * @param {unknown} app  { id, userId, organizationId }
 * @param {unknown} model
 * @param {{ contextSources?: unknown }} step
 * @param {Record<string, any>} ctx
 * @param {Record<string, unknown>} scope
 * @returns {Promise<string>}
 */
async function resolveContextSources(app, model, step, ctx, scope) {
    const list = Array.isArray(step.contextSources) ? step.contextSources : [];
    if (list.length === 0) return '';
    /** @type {string[]} */
    const parts = [];
    for (const entry of list) {
        if (!entry || typeof entry !== 'object' || !entry.source) continue;
        const value = await resolvePromptContext(app, model, entry.source, ctx, scope);
        const text = serializePromptContext(value);
        if (!text) continue;
        const label = typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : 'Context';
        parts.push(`${label}:\n${text}`);
    }
    return parts.join('\n\n');
}

/**
 * Resolve `promptContext` — the one binding on a step that is allowed to READ.
 *
 * `resolveBinding` deliberately answers null for record/records/aggregate, so an
 * author who pointed the AI draft button at "the open ticket" got a prompt with
 * no ticket in it: the instruction sentence, alone, every time. Data kinds are
 * routed to stepDataSource instead, which runs the real query compiler under the
 * VIEWER's row-level access. Everything else keeps the narrow rules.
 * @param {unknown} app  { id, userId, organizationId }
 * @param {unknown} model
 * @param {unknown} binding
 * @param {Record<string, any>} ctx
 * @param {Record<string, unknown>} scope
 * @returns {Promise<unknown>}
 */
async function resolvePromptContext(app, model, binding, ctx, scope) {
    const stepDataSource = require('../stepDataSource');
    if (stepDataSource.isDataBinding(binding)) {
        return stepDataSource.resolveDataBinding(app, /** @type {{ tables: unknown }} */ (model), binding, {
            viewer: writeViewer(ctx),
            role: ctx.role ?? null,
            resolveValue: (b) => resolveBinding(b, ctx, scope),
            // 200, not the 50-row default: promptContext is how a template
            // feeds a VOCABULARY table into the model (a 65-row materials
            // list, an operations list) and silently truncating one at 50
            // makes the model "invent" the missing entries' absence. Rows
            // this size are a few thousand tokens at worst. A read that ran out
            // of time says so in the prompt (timeoutNote) instead of nothing.
            maxRows: 200, timeoutNote: true,
        });
    }
    return resolveBinding(binding, ctx, scope);
}

module.exports = { MAX_PROMPT_CONTEXT_CHARS, serializePromptContext, resolveContextSources, resolvePromptContext };
