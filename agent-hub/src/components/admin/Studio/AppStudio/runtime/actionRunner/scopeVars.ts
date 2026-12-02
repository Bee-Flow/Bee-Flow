/**
 * The variables a request to the server carries: only those the server can read for it.
 *
 * A server step reads a variable only through its own text: a formula (`vars.rows`,
 * `vars["Cost center"]`), a prompt placeholder (`{{vars.rows}}`, or `{{rows}}`), a template.
 * So the step's JSON names every variable it reads. A derived variable is worked out again on
 * the server from the variables its formula names, so those go along too. A step that reads
 * the whole bag (`vars` on its own, `keys(vars)`, `vars[someName]`) gets every variable.
 *
 * A long list or AI answer kept in a variable then rides only with the steps that read it,
 * not with every later step of the action (the server refuses a body above its limit). The
 * match is on the name occurring anywhere in the text, so a name that happens to occur in a
 * label only sends a little more than needed, never less.
 *
 * A background start runs the whole action on the server: the text is the action, the actions
 * it names (call_action) and theirs.
 */
import type { RunStep, RunnableAction, Vars } from './core';
import type { RunnerContext } from './runnerContext';
import type { SeqState } from './serverSteps';
import { wideScopeBody } from './wideScope';

/** `vars` as a whole: not followed by `.name`, `?.name` or `["…"]`. */
const WHOLE_VARS = /\bvars\b(?!\s*\??\.\s*[\p{L}\p{N}_$]|\s*\[\s*\\?["'`])/u;

type Decl = { name?: unknown };

function textOf(value: unknown): string {
    try {
        return JSON.stringify(value) || '';
    } catch {
        return '';
    }
}

/** Whether `name` occurs in `text` (as written, or as JSON writes it inside a string). */
function mentions(text: string, name: string): boolean {
    if (!name) return false;
    if (text.includes(name)) return true;
    const escaped = JSON.stringify(name).slice(1, -1);
    return escaped !== name && text.includes(escaped);
}

/** The declaration text per declared variable name. */
function declarations(variables: unknown): Map<string, string> {
    const out = new Map<string, string>();
    if (!Array.isArray(variables)) return out;
    for (const decl of variables as Decl[]) {
        if (decl && typeof decl.name === 'string' && decl.name) out.set(decl.name, textOf(decl));
    }
    return out;
}

/**
 * The part of `vars` that `text` can read, with the variables the declarations of the read
 * ones name in turn. All of `vars` when the text reads the bag as a whole.
 */
export function varsReadByText(vars: Vars | null | undefined, text: string, variables?: unknown): Vars {
    const all: Vars = vars && typeof vars === 'object' ? vars : {};
    if (WHOLE_VARS.test(text)) return all;
    const decls = declarations(variables);
    const names = new Set([...Object.keys(all), ...decls.keys()]);
    const read = new Set<string>();
    let haystack = text;
    for (let grew = true; grew;) {
        grew = false;
        for (const name of names) {
            if (read.has(name) || !mentions(haystack, name)) continue;
            read.add(name);
            grew = true;
            const decl = decls.get(name);
            if (!decl) continue;
            if (WHOLE_VARS.test(decl)) return all;
            haystack += decl;
        }
    }
    const out: Vars = {};
    for (const name of read) if (Object.hasOwn(all, name)) out[name] = all[name];
    return out;
}

/** The variables one server step (its JSON, children included) can read. */
export function varsForStep(vars: Vars | null | undefined, step: RunStep, variables?: unknown): Vars {
    return varsReadByText(vars, textOf(step), variables);
}

/** The text of an action and of every action it names, and theirs: what a server walk of it reads. */
function actionText(action: RunnableAction, actions: Record<string, unknown> | null | undefined): string {
    let text = textOf(action);
    if (!actions || typeof actions !== 'object') return text;
    const taken = new Set<string>();
    for (let grew = true; grew;) {
        grew = false;
        for (const [id, other] of Object.entries(actions)) {
            if (taken.has(id) || !text.includes(JSON.stringify(id))) continue;
            taken.add(id);
            text += textOf(other);
            grew = true;
        }
    }
    return text;
}

/** The variables a background run of `action` can read. */
export function varsForAction(
    vars: Vars | null | undefined,
    action: RunnableAction,
    definition: { actions?: Record<string, unknown>; variables?: unknown } | null | undefined,
): Vars {
    return varsReadByText(vars, actionText(action, definition?.actions), definition?.variables);
}

/**
 * What a /step body adds to the step's ordinal and form values: the variables the step reads
 * (in place of all of them) and, for an app with the wide server scope, the roots it names.
 */
export function stepScopeBody(ctx: RunnerContext, step: RunStep, st: SeqState): Record<string, unknown> {
    return { ...wideScopeBody(ctx, step, st), vars: varsForStep(st.vars, step, ctx.live.current.definition?.variables) };
}
