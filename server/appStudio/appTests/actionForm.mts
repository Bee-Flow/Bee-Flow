/**
 * What the simple form of the Tests tab needs per action (./kinds/action.mts tests it): its name,
 * its kind and first steps, the steps a test gives an answer, and what runs it (the label of its
 * button, the screen of its form, with that form's fields). Pure.
 */

import { TEST_MOCK_KINDS, isObject } from '../mcpRunActionPolicy.mts';
import { mockablePaths } from './mockStep.mts';
import { actionPlaces } from '../goLive/names.mts';
import { walkNodes } from '../goLive/defWalk.mts';
import { nodeActionRefs } from '../nodeActionRefs.mts';

type Obj = Record<string, unknown>;

function actionOf(def: unknown, actionId: string): Obj | null {
    const actions = isObject(def) && isObject(def.actions) ? def.actions : {};
    return Object.hasOwn(actions, actionId) && isObject(actions[actionId]) ? actions[actionId] as Obj : null;
}

/** The name a person gave an action, or null. */
export function nameOf(action: Obj | null): string | null {
    return action && typeof action.name === 'string' && action.name.trim() ? action.name.trim() : null;
}

const MAX_FORM_STEPS = 50;

/**
 * What the simple form of the Tests tab needs per action: its name (null when it has none), its
 * kind and the kinds of its first steps (the editor names it by what it does), and the steps a
 * test gives an answer (path, kind, and the variable the step fills, when it has one).
 */
/** A field of a form: the name its value goes in (`form.<name>`) and the label a person sees. */
export type FormField = { name: string; label: string };

/** The fields inside a form node, each by its name once, in the order of the form. */
function fieldsOfForm(form: Obj): FormField[] {
    const out: FormField[] = [];
    const walk = (nodes: unknown): void => {
        for (const n of Array.isArray(nodes) ? nodes : []) {
            if (!isObject(n)) continue;
            const props = isObject(n.props) ? n.props : {};
            const name = typeof props.name === 'string' ? props.name.trim() : '';
            if (name && n.type !== 'form' && !out.some((f) => f.name === name)) {
                out.push({ name, label: typeof props.label === 'string' && props.label.trim() ? props.label.trim() : name });
            }
            walk(n.children);
        }
    };
    walk(form.children);
    return out;
}

/** A field's own starting value as the form shows it: a value, or today / now on `clock` (`today`: YYYY-MM-DD, `now`: ISO). */
function startValue(node: Obj, clock: { today: string; now: string }): unknown {
    const props = isObject(node.props) ? node.props : {};
    const given = props.defaultValue;
    if (given === undefined || given === null || given === '') return undefined;
    const isDate = node.type === 'input_date' || node.type === 'input_datetime';
    if (!isDate) return typeof given === 'object' ? undefined : given;
    const withTime = node.type === 'input_datetime' && props.withTime !== false;
    if (given === 'today') return withTime ? `${clock.today}T00:00` : clock.today;
    if (given === 'now') return withTime ? clock.now.slice(0, 16) : clock.today;
    return withTime ? String(given).slice(0, 16) : String(given).slice(0, 10);
}

/**
 * The starting values of the fields of the form that sends to `actionId` (the first one), by field
 * name: what a person who only presses the button sends. A test that gives no value for such a field
 * runs with it, as the form would.
 */
export function formStartValues(def: Obj, actionId: string, clock: { today: string; now: string }): Obj {
    const out: Obj = {};
    let done = false;
    walkNodes(def, ({ node }) => {
        if (done || node.type !== 'form' || !nodeActionRefs(node).some((ref) => ref.actionId === actionId)) return;
        done = true;
        const walk = (nodes: unknown): void => {
            for (const n of Array.isArray(nodes) ? nodes : []) {
                if (!isObject(n)) continue;
                const props = isObject(n.props) ? n.props : {};
                const name = typeof props.name === 'string' ? props.name.trim() : '';
                const value = name && n.type !== 'form' && !Object.hasOwn(out, name) ? startValue(n, clock) : undefined;
                if (value !== undefined) out[name] = value;
                walk(n.children);
            }
        };
        walk(node.children);
    });
    return out;
}

/** Per action a form sends to, the fields of that form: what a test of the action can fill in. */
function formFieldsByAction(def: Obj): Map<string, FormField[]> {
    const out = new Map<string, FormField[]>();
    walkNodes(def, ({ node }) => {
        if (node.type !== 'form') return;
        for (const ref of nodeActionRefs(node)) if (!out.has(ref.actionId)) out.set(ref.actionId, fieldsOfForm(node));
    });
    return out;
}

/**
 * The actions as the test form shows them: name, kind and first steps, the steps a test answers,
 * and what runs it (the label of its button, the screen of its form, with that form's fields), so
 * an action without a name is called after what a person clicks, never after its steps alone.
 */
export function actionsForForm(def: Obj): Obj[] {
    const actions = isObject(def.actions) ? def.actions : {};
    const screens: Record<string, string> = {};
    for (const s of Array.isArray(def.screens) ? def.screens : []) if (isObject(s) && typeof s.id === 'string' && typeof s.name === 'string' && s.name.trim()) screens[s.id] = s.name.trim();
    const places = actionPlaces(def, screens);
    const fields = formFieldsByAction(def);
    return Object.keys(actions).filter((id) => isObject(actions[id])).map((id) => {
        const action = actions[id] as Obj;
        const steps = action.kind === 'sequence' && Array.isArray(action.steps) ? action.steps.filter(isObject) : [];
        const byPath = new Map<string, Obj>();
        steps.forEach((st, i) => byPath.set(`steps[${i}]`, st));
        const opts = { rootId: id, kinds: TEST_MOCK_KINDS, resolveCallee: (callee: string) => actionOf(def, callee) };
        const mockable = mockablePaths(action, opts).slice(0, MAX_FORM_STEPS).map((p) => {
            const resultVar = byPath.get(p.path)?.resultVar;
            return { path: p.path, kind: p.kind, ...(typeof resultVar === 'string' && resultVar ? { resultVar } : {}) };
        });
        return {
            id, name: nameOf(action), kind: String(action.kind ?? ''), stepCount: steps.length,
            stepKinds: steps.slice(0, 3).map((st) => String(st.kind ?? '')), mockable,
            ...(places.buttons[id] ? { button: places.buttons[id] } : {}),
            ...(places.forms[id] ? { form: places.forms[id] } : {}),
            ...(fields.has(id) ? { formFields: fields.get(id) } : {}),
        };
    });
}
