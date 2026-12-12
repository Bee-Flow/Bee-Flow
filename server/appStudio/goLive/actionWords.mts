/**
 * What an action without a name does, in the words the Tests view of the editor uses for it
 * (agent-hub tests/actionWords.ts with inspector/actionLabels.ts): its kind and its first steps,
 * "A flow of 3 steps (Add a row, Send an e-mail)". Two actions that read the same are numbered in
 * the order of the definition, so the lines of the check before publication and of "What changes"
 * tell them apart. Keys of the editor's dictionary, so the person reads them in their language. Pure.
 */

import { actionsOf, isObject, listOf } from './defWalk.mts';
import type { Obj } from './defWalk.mts';
import { englishOf, msg } from './say.mts';
import type { Msg } from './say.mts';

/** The word for an action kind or a step kind, as the inspector says it; null for a kind without one. */
const KIND_KEYS: Readonly<Record<string, string>> = Object.freeze({
    send_email: 'studio_apps_insp.labels.send_email', call_action: 'app_studio.inspector.kind_call_action',
    create_record: 'studio_apps_insp.labels.add_row', ai_extract: 'studio_apps_insp.labels.ai_extract',
    ai_generate: 'studio_apps_insp.labels.ai_generate', kb_query: 'studio_apps_insp.labels.ai_kb_query',
    run_automation: 'studio_apps_insp.labels.run_automation', toast: 'studio_apps_insp.labels.show_message',
    open_url: 'studio_apps_insp.labels.open_web_page', open_modal: 'studio_apps_insp.labels.open_dialog',
    close_modal: 'studio_apps_insp.labels.close_dialog',
});

const STEPS_SHOWN = 3;

function kindWord(kind: unknown): Msg | null {
    return typeof kind === 'string' && Object.hasOwn(KIND_KEYS, kind) ? msg(KIND_KEYS[kind]) : null;
}

/** "A flow of 3 steps (Add a row, Send an e-mail)", or the word for the action's kind; null when nothing says more than "an action". */
export function describeAction(action: Obj): Msg | null {
    if (action.kind !== 'sequence') return kindWord(action.kind);
    const steps = listOf(action.steps).filter(isObject);
    const base = !steps.length ? msg('studio_apps_insp.labels.flow')
        : msg(steps.length === 1 ? 'studio_apps_insp.labels.flow_one_step' : 'studio_apps_insp.labels.flow_steps', { count: steps.length });
    const words = steps.slice(0, STEPS_SHOWN).map((s) => kindWord(s.kind)).filter((w): w is Msg => w !== null);
    return words.length ? msg('studio_tests.action_described', { base, steps: words }) : base;
}

/**
 * Per action without a name of its own (`named`: id → its name or its button's label), what it does;
 * two that read the same, or read as a named one, get a number.
 */
export function describedActions(def: unknown, named: Readonly<Record<string, string>>): Record<string, Msg> {
    const out: Record<string, Msg> = {};
    const seen = new Map<string, number>(Object.values(named).map((n) => [n, 1]));
    for (const [id, action] of actionsOf(def)) {
        if (Object.hasOwn(named, id)) continue;
        const words = describeAction(action);
        if (!words) continue;
        const text = englishOf(words);
        const n = (seen.get(text) ?? 0) + 1;
        seen.set(text, n);
        out[id] = n === 1 ? words : msg('studio_tests.action_numbered', { label: words, n });
    }
    return out;
}
