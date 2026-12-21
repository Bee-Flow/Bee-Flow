/**
 * The words a person knows an action by in the Tests view: the name they gave it, else what runs
 * it ("The button “Quick ticket”", "The form on “New ticket”"), else what it does ("A flow of 3
 * steps (AI · generate / summarize, Send an e-mail)"), never its id. Two actions
 * that read the same get a number. Also what a test is about, and the error of a save or a run said
 * from its key (the server sends a refusal of an unknown part of a test as a key with values).
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppAction } from '../inspector/appDefinition';
import { describeAction } from '../inspector/actionLabels';
import type { ActionInfo, DataInfo, ScenarioTargets, TestSummary } from './testsApi';

/** What an action does, from its kind and its first steps, when it has no name. */
function describe(info: ActionInfo, t: TranslateFn): string {
    const steps = Array.from({ length: info.stepCount }, () => ({}));
    const base = describeAction(info.id, { kind: info.kind, steps } satisfies AppAction, null, null, t);
    if (base === info.id) return t('studio_tests.label_action', 'An action without a name');
    const stepWords = info.stepKinds
        .map((kind) => describeAction('', { kind } satisfies AppAction, null, null, t))
        .filter((w) => w !== '');
    return stepWords.length ? t('studio_tests.action_described', '{base} ({steps})', { base, steps: stepWords.join(', ') }) : base;
}

/** An action without a name, by what a person clicks to run it: its button, or the form it is sent from. */
function placeOf(info: ActionInfo, t: TranslateFn): string | null {
    if (info.button?.trim()) return t('studio_tests.action_of_button', 'The button “{label}”', { label: info.button.trim() });
    if (info.form?.trim()) return t('studio_tests.action_of_form', 'The form on “{screen}”', { screen: info.form.trim() });
    return null;
}

function numberDuplicate(label: string, seen: Map<string, number>, t: TranslateFn) {
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return n === 1 ? label : t('studio_tests.action_numbered', '{label} ({n})', { label, n });
}

/** Per action id, the words it is shown with; two that read the same are numbered. */
export function actionWordsOf(actions: readonly ActionInfo[] | null | undefined, t: TranslateFn): Record<string, string> {
    const out: Record<string, string> = {};
    const seen = new Map<string, number>();
    for (const info of actions ?? []) {
        const label = info.name?.trim() || placeOf(info, t) || describe(info, t);
        out[info.id] = numberDuplicate(label, seen, t);
    }
    return out;
}

/** The words of each action of a definition, the way the Tests view says them (the run log names actions by them too). */
export function actionWordsOfDefinition(actions: Readonly<Record<string, unknown>> | null | undefined, t: TranslateFn): Record<string, string> {
    const infos: ActionInfo[] = Object.entries(actions ?? {}).map(([id, raw]) => {
        const a = (raw && typeof raw === 'object' ? raw : {}) as { name?: unknown; kind?: unknown; steps?: unknown };
        const steps: unknown[] = Array.isArray(a.steps) ? a.steps : [];
        return {
            id, name: typeof a.name === 'string' ? a.name : null, kind: typeof a.kind === 'string' ? a.kind : 'sequence',
            stepCount: steps.length, stepKinds: steps.slice(0, 3).map((st) => String((st as { kind?: unknown } | null)?.kind ?? '')), mockable: [],
        };
    });
    return actionWordsOf(infos, t);
}

/** The actions of the tests list, with the words each is shown with. */
export function actionsOfList(list: { actions?: ActionInfo[]; data?: DataInfo; scenarios?: ScenarioTargets } | null | undefined, t: TranslateFn): { actions: ActionInfo[]; words: Record<string, string> } {
    const actions = list?.actions ?? [];
    const words = { ...actionWordsOf(actions, t), ...dataWordsOf(list?.data, t) };
    if (list?.scenarios) addTriggerWords(list.scenarios, words, t);
    return { actions, words };
}

function addTriggerWords({ tables, triggers }: ScenarioTargets, words: Record<string, string>, t: TranslateFn) {
    const seen = new Map<string, number>();
    const events = new Map([
        ['create', t('studio_tests.event_create', 'Add a row')],
        ['update', t('studio_tests.event_update', 'Change a row')],
        ['delete', t('studio_tests.event_delete', 'Remove a row')],
    ]);
    for (const trigger of triggers) {
        const table = tables.find(row => row.id === trigger.tableId);
        const on = trigger.on.map(event => events.get(event)).filter(Boolean).join(', ');
        const off = trigger.enabled ? '' : t('studio_tests.trigger_disabled', 'Disabled');
        const action = Object.hasOwn(words, trigger.actionId) ? words[trigger.actionId] : undefined;
        const label = [table?.name, on, action, off].filter(Boolean).join(' · ');
        words[`triggerId:${trigger.id}`] = numberDuplicate(label, seen, t);
    }
}

/** What a data test is about, by the name a person gave the source, the table or the measure (`source:<id>`, `table:<key>`, `measure:<key>`). */
function dataWordsOf(data: DataInfo | undefined, t: TranslateFn): Record<string, string> {
    const out: Record<string, string> = {};
    for (const s of data?.sources ?? []) out[`source:${s.id}`] = t('studio_tests.label_load', 'The load of source “{name}”', { name: s.name });
    for (const r of data?.recipes ?? []) out[`table:${r.key}`] = t('studio_tests.label_recipe', 'The recipe of table “{name}”', { name: r.name });
    for (const m of data?.measures ?? []) out[`measure:${m.key}`] = t('studio_tests.label_measure', 'The measure “{name}”', { name: m.name });
    return out;
}

/** What a test is about, in the person's words. */
export function testAbout(test: Pick<TestSummary, 'target' | 'label' | 'labelKey' | 'labelValues'>, words: Record<string, string>, t: TranslateFn): string {
    const id = typeof test.target.actionId === 'string' ? test.target.actionId : '';
    if (id && Object.hasOwn(words, id)) return words[id];
    for (const kind of ['source', 'table', 'measure', 'component', 'triggerId'] as const) {
        const ref = typeof test.target[kind] === 'string' ? `${kind}:${test.target[kind]}` : '';
        if (ref && Object.hasOwn(words, ref)) return words[ref];
    }
    return test.labelKey ? t(test.labelKey, test.label, test.labelValues ?? {}) : test.label;
}

/** The error of a call, said from the key the server sent with it when there is one. */
export function testErrorText(e: unknown, t: TranslateFn, fallback: string): string {
    const err = e && typeof e === 'object' ? e as { message?: unknown; body?: unknown } : {};
    const body = err.body && typeof err.body === 'object' ? err.body as { details?: unknown } : {};
    const details = body.details && typeof body.details === 'object' ? body.details as { key?: unknown; values?: unknown } : {};
    const message = typeof err.message === 'string' && err.message ? err.message : fallback;
    if (typeof details.key !== 'string') return message;
    const values = details.values && typeof details.values === 'object' ? details.values as Record<string, unknown> : {};
    return t(details.key, message, values);
}
