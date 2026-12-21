// GENERATED from agent-hub/src/components/automation/Builder/flow/renameFormField.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * Renaming a form question's BINDING NAME, and everything that points at it.
 *
 * A form field has two names. The LABEL is what the visitor reads and may be
 * edited freely. The `name` is the binding — `trigger.output.<name>`, or
 * `steps.<pageId>.output.<name>` on a later page — and until now it was slugged
 * once at creation and frozen, because re-deriving it from the label would
 * silently break every downstream step that mapped off it. Frozen was the safe
 * answer, not a good one: an author who renamed "Jouw naam" to "Contactpersoon"
 * was left binding `jouw_naam` forever, with no way to fix it.
 *
 * So the name is editable, and renaming it rewrites every reference in the SAME
 * edit. That is the whole point of this module: the rename and the rewrite are
 * one operation over the whole definition, never two.
 *
 * What gets rewritten in the root graph (including the call to a
 * flowlet, whose own trigger.output is a separate parameter contract):
 *
 *   ref       { kind:'ref', path:'trigger.output.old' }        → …output.new
 *   template  "Dag {{trigger.output.old}}"                      → {{…output.new}}
 *   expr      "trigger.output.old == 'x'"                       → …output.new
 *   plain     a condition's `expr`, a loop's `overRef`, a `sourceRef`, the
 *             `{{…}}` of a prompt or a notification body: the same three,
 *             without the wrapper
 *   showIf    "form.old == 'x'" on the other questions of the page → form.new
 *
 * Three rules it follows, each of which is a bug it exists to avoid:
 *
 *   • Only THIS field's base. `trigger.output.name` and
 *     `steps.fp_2.output.name` are different questions that happen to share a
 *     slug; rewriting by field name alone would rename both.
 *   • Only a WHOLE segment. Renaming `naam` must not touch `naam_bedrijf`, and
 *     must still catch `trigger.output.naam.text` and `trigger.output["naam"]`.
 *   • String literals in an expression are left alone, so
 *     `reason == "trigger.output.old failed"` keeps its message. Same rule, and
 *     the same tokenizer discipline, as portability.js's rekeying.
 *
 * Pure: takes a definition, returns a new one. Never mutates its argument.
 */

import { replaceTemplate } from '@/shared/expr';
import { scanExprPaths } from '@/features/flow-editor/bindings/refTokens';
import { parse, sameTok, suffixText } from '../mapping/pathTokens';

type JsonValue = string | number | boolean | null | undefined | JsonObject | JsonValue[];
interface JsonObject { [key: string]: JsonValue }
interface FormField { name?: string; [key: string]: unknown }
interface FormLike { fields?: Array<FormField | null>; [key: string]: unknown }
interface FormStep { id?: string; form?: FormLike | null; [key: string]: unknown }
interface Def {
    trigger?: FormStep | null;
    steps?: FormStep[];
    layers?: Record<string, { steps?: FormStep[] }>;
    [key: string]: unknown;
}

/**
 * `<base>.<from>` → `<base>.<to>`, in a single ref path.
 *
 * Both spellings a binding can use are handled, and both only when `from` is a
 * COMPLETE segment: what follows must be the end of the path, a dot, or an
 * opening bracket.
 */
export function renameFieldPath(path: string, base: string, from: string, to: string): string;
export function renameFieldPath(path: unknown, base: string, from: string, to: string): unknown;
export function renameFieldPath(path: unknown, base: string, from: string, to: string): unknown {
    if (typeof path !== 'string' || !base || !from || !to) return path;
    const prefix = parse(base);
    const tokens = parse(path);
    if (!prefix || !tokens || !prefix.every((token, i) => sameTok(token, tokens[i]))) return path;
    const field = tokens[prefix.length];
    if (field?.type !== 'prop' || field.key !== from) return path;
    // Keep the author's preferred spelling and any unrelated nested keys.
    for (const quote of ['"', "'"]) {
        const head = `${base}[${quote}${from}${quote}]`;
        if (path.startsWith(head)) return `${base}[${quote}${to}${quote}]${path.slice(head.length)}`;
    }
    const dotted = `${base}.${from}`;
    if (path.startsWith(dotted)) return `${base}.${to}${path.slice(dotted.length)}`;
    return `${base}.${to}${suffixText(tokens.slice(prefix.length + 1))}`;
}

/** Keep whitespace and braces around the runtime's quote-aware placeholders. */
function renameInTemplate(str: string, base: string, from: string, to: string): string {
    return replaceTemplate(str, (inner: string, raw: string) => raw.replace(inner, () => renameFieldPath(inner, base, from, to)));
}

/** A quoted key belongs to a path. A string literal in the formula never does. */
function renameInExpr(src: string, base: string, from: string, to: string): string {
    return scanExprPaths(src, [base.split('.')[0] ?? base])
        .map(part => 'path' in part ? renameFieldPath(part.path, base, from, to) : part.text)
        .join('');
}

/** Which payload field of each binding kind holds an expression-ish string, and how to rename inside it. */
const BINDING_RENAMERS = new Map<string, { field: 'path' | 'value'; rename: (text: string, base: string, from: string, to: string) => string }>([
    ['ref', { field: 'path', rename: renameFieldPath }],
    ['template', { field: 'value', rename: renameInTemplate }],
    ['expr', { field: 'value', rename: renameInExpr }],
]);

/** The plain-string fields that hold an EXPRESSION: a condition's or a switch case's `expr`, a stage's or a step's `when`. */
const EXPR_KEYS = new Set(['expr', 'when']);

/** One rename in flight, and how many bindings it has moved so far. */
interface Rename { base: string; from: string; to: string; counter: { count: number } }

/**
 * A reference that is not wrapped in a binding: a condition's `expr`, a
 * loop's `overRef`, a `sourceRef` / `arrayRef`, the `{{…}}` of a prompt or a
 * notification body. The field's role decides how it is read (the server's
 * validate/stepRules/refSurfaces.js): an expression under an expression key,
 * a template when it has placeholders, otherwise one whole reference path.
 * Prose is none of these and is left alone.
 */
function renamePlain(text: string, key: string, r: Rename): string {
    if (EXPR_KEYS.has(key)) return renameInExpr(text, r.base, r.from, r.to);
    if (text.includes('{{')) return renameInTemplate(text, r.base, r.from, r.to);
    return renameFieldPath(text, r.base, r.from, r.to);
}

/**
 * Deep-walk a value, returning a rewritten COPY and counting what changed.
 *
 * Only objects whose `kind` is one of the four binding kinds are wrappers;
 * a `literal` ships verbatim at run time, so its payload is left alone — the
 * same carve-out bind.js and portability.js make. `key` is the field a plain
 * string sits under; null inside a pinned output, which is data from a run
 * and never a reference.
 */
function rewriteDeep(value: JsonValue, r: Rename, key: string | null): JsonValue {
    if (key === null) return value;
    if (typeof value === 'string') {
        const next = renamePlain(value, key, r);
        if (next !== value) r.counter.count += 1;
        return next;
    }
    if (Array.isArray(value)) return value.map((v: JsonValue) => rewriteDeep(v, r, key));
    if (value === null || typeof value !== 'object') return value;

    const bound = rewriteWrapper(value, r);
    if (bound) return bound;

    const out: JsonObject = {};
    for (const k of Object.keys(value)) out[k] = rewriteDeep(value[k], r, k === 'pinnedOutput' ? null : k);
    return out;
}

/** A binding wrapper with its payload renamed (a literal: copied as it is), or null when `value` is not one. */
function rewriteWrapper(value: JsonObject, r: Rename): JsonObject | null {
    const kind = typeof value.kind === 'string' ? value.kind : null;
    if (kind === 'literal') return { ...value };
    const wrapper = kind ? BINDING_RENAMERS.get(kind) : undefined;
    const current = wrapper ? value[wrapper.field] : undefined;
    if (!wrapper || typeof current !== 'string') return null;
    const next = wrapper.rename(current, r.base, r.from, r.to);
    if (next !== current) r.counter.count += 1;
    return { ...value, [wrapper.field]: next };
}

/**
 * Rename the field itself inside one form declaration, and the `form.<name>`
 * in the `showIf` of the questions on the same page: a condition names its
 * questions page-locally (`form.contact == "email"`), so it moves with them.
 */
function renameInForm(form: FormLike | null | undefined, from: string, to: string, counter: { count: number }): FormLike | null | undefined {
    if (!form || !Array.isArray(form.fields)) return form;
    let hit = false;
    const fields = form.fields.map((f: FormField | null) => {
        if (!f) return f;
        let next: FormField = f;
        if (f.name === from) {
            hit = true;
            next = { ...next, name: to };
        }
        if (typeof f.showIf === 'string') {
            const showIf = renameInExpr(f.showIf, 'form', from, to);
            if (showIf !== f.showIf) {
                hit = true;
                counter.count += 1;
                next = { ...next, showIf };
            }
        }
        return next;
    });
    return hit ? { ...form, fields } : form;
}

/** Every place a form declaration can live: the triggers and the form_page steps. */
function mapForms(def: Def, base: string, from: string, to: string, counter: { count: number }): Def {
    const isTriggerBase = base === 'trigger.output';
    const pageId = isTriggerBase ? null : /^steps\.([^.]+)\.output$/.exec(base)?.[1] || null;

    const mapStep = (step: FormStep): FormStep => {
        if (!step || typeof step !== 'object') return step;
        if (pageId && step.id === pageId && step.form) return { ...step, form: renameInForm(step.form, from, to, counter) };
        return step;
    };
    const mapSteps = (steps: FormStep[] | undefined) => (Array.isArray(steps) ? steps.map(mapStep) : steps);

    const next = { ...def };
    if (isTriggerBase && next.trigger?.form) {
        next.trigger = { ...next.trigger, form: renameInForm(next.trigger.form, from, to, counter) };
    }
    if (!isTriggerBase) next.steps = mapSteps(next.steps);
    return next;
}

/** A name the server's PARAM_NAME_RE will accept. */
export function isValidFieldName(name: unknown): name is string {
    return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(name);
}

/**
 * Rename one form question's binding name across a whole definition.
 *
 * @param {object} definition  the ROOT definition (flowlet layers included)
 * @param {object} opts
 *   @param {string} opts.base  'trigger.output' or 'steps.<pageId>.output'
 *   @param {string} opts.from  the current binding name
 *   @param {string} opts.to    the new one
 * @returns {{definition: object, rewritten: number, ok: boolean, error?: string}}
 *   `rewritten` counts the BINDINGS that moved, so the caller can tell the
 *   author what just happened to the rest of their automation.
 */
export function renameFormField(definition: unknown, { base, from, to }: { base?: string; from?: string; to?: string } = {}): { definition: unknown; rewritten: number; ok: boolean; error?: string } {
    if (!definition || typeof definition !== 'object') return { definition, rewritten: 0, ok: false, error: 'No automation to edit.' };
    if (!base || !from || !to) return { definition, rewritten: 0, ok: false, error: 'Nothing to rename.' };
    if (from === to) return { definition, rewritten: 0, ok: true };
    if (!isValidFieldName(to)) {
        return { definition, rewritten: 0, ok: false, error: 'A binding name starts with a letter and holds only letters, digits and underscores.' };
    }

    const counter = { count: 0 };
    // The declaration first, then the references — order is irrelevant to the
    // result (they touch disjoint keys) but this way a failure to find the
    // field cannot leave half a rename behind.
    const { layers, ...root } = definition as Def;
    const renamed = mapForms(root, base, from, to, counter);
    const rewritten = rewriteDeep(renamed as JsonObject, { base, from, to, counter }, '') as JsonObject;
    return { definition: layers ? { ...rewritten, layers } : rewritten, rewritten: counter.count, ok: true };
}

/**
 * Would `to` collide with another question on the SAME page? The server drops
 * a duplicate name silently (normalizeFields keeps the first), so a collision
 * has to be refused before the edit, not discovered after it.
 */
export function fieldNameTaken(fields: unknown, to: string, from?: string): boolean {
    return (Array.isArray(fields) ? fields : []).some((f: FormField | null) => f?.name === to && f?.name !== from);
}
