// @typecheck strict
'use strict';
/**
 * The model's side of a test over the AI builder's POST /builder/stream: a scripted adapter and the
 * model choice that names it, swapped on their modules before the route loads, and the SSE events of
 * a turn read back. Each model round takes the next scripted step (a tool call or a line of text);
 * `seen` holds what each round was given: the messages, their roles past the system lines, and the
 * names of the tools on its menu.
 *
 * Require it first: a builder stream test runs on the per-app Postgres engine and without the design
 * brief's own model call, which the modules read when they load.
 */

process.env.STUDIO_APP_ENGINE = 'pg';
process.env.STUDIO_APP_DESIGN_BRIEF = 'off';

/** @typedef {(onEvent: (type: string, data: unknown) => void) => void | Promise<void>} ScriptStep */

/**
 * @param {{ usage?: { prompt_tokens: number, completion_tokens: number } }} [opts]
 */
function scriptBuilderModel({ usage = { prompt_tokens: 10, completion_tokens: 5 } } = {}) {
    /** @type {ScriptStep[]} */
    const script = [];
    /** @type {Array<{ text: string, roles: string[], tools: string[] }>} */
    const seen = [];
    /** @type {(id: string, name: string, input: unknown) => ScriptStep} */
    const call = (id, name, input) => (onEvent) => { onEvent('tool_use', { id, name, input }); onEvent('done', usage); };
    /** @type {(text: string) => ScriptStep} */
    const say = (text) => (onEvent) => { onEvent('text', { text }); onEvent('done', usage); };
    // A stand-in for the two seams: only what a turn calls on them.
    /** @type {{ getAdapter: unknown }} */ (require('../core/providers')).getAdapter = () => ({
        supportsVision: () => false,
        /** @param {unknown} _key @param {unknown} _url @param {unknown} _model @param {Array<{ role: string }>} messages @param {{ tools?: Array<{ function: { name: string } }> }} options @param {(type: string, data: unknown) => void} onEvent */
        async stream(_key, _url, _model, messages, options, onEvent) {
            seen.push({ text: JSON.stringify(messages), roles: messages.filter((m) => m.role !== 'system').map((m) => m.role), tools: (options.tools || []).map((t) => t.function.name) });
            await (script.shift() ?? say('Done.'))(onEvent);
        },
    });
    /** @type {{ resolveBuilderModel: unknown }} */ (require('../usecases/ai/appStudioBuilder/modelSelection')).resolveBuilderModel = async () => ({
        resolvedTier: 'thinking', modelId: 'scripted-model', tier: {}, cfg: { providerType: 'mock', url: '', apiKey: 'k' },
    });
    return { script, seen, call, say };
}

/**
 * The SSE events of one turn.
 * @param {string} text
 * @returns {Array<{ event: string, data: any }>}
 */
function eventsOf(text) {
    return /** @type {Array<{ event: string, data: any }>} */ (text.split('\n\n').map((block) => {
        const ev = /^event: (.+)$/m.exec(block);
        const data = /^data: (.+)$/m.exec(block);
        return ev && data ? { event: ev[1], data: JSON.parse(data[1]) } : null;
    }).filter(Boolean));
}

module.exports = { scriptBuilderModel, eventsOf };
