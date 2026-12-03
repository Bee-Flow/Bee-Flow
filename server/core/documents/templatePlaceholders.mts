/**
 * A TEMPLATE downloaded or printed from the Documents editor, with its gaps
 * shown instead of refused.
 *
 * A template keeps no sample values (stores/documentStore.js drops them for
 * anything that is not a plain document), so a template with a required field
 * could never be rendered: the fill refused on the missing value. For the
 * editor's own PDF and .pptx of a TEMPLATE, each value the body prints and
 * nobody gave is printed as its label in brackets ("[Customer name]"), a list
 * gets one row of such labels, and what is still open (a required value, a
 * section whose rule has no answer yet) does not block the file.
 *
 * The editor's download of a template asks for this, and the Documents
 * viewer's download of a document (`placeholders=1`: the viewer shows the
 * document with its gaps as labels, so the file it gives is that one). The
 * editor's download of a document keeps refusing (it explains and opens
 * "Fill in & preview"), and an
 * automation or an app filling a template with a run's data keeps refusing a
 * missing required value: an invoice with "[Customer name]" on it must never
 * be sent.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Values = Record<string, unknown>;
type Field = { key: string; label?: string; type?: string };
type Parameter = Field & { fields?: Field[] };
type Rule = { parameter?: string; all?: Rule[]; any?: Rule[] } | null | undefined;
type Issue = { code: string; key?: string; message?: string };
type Fill = { valid: boolean; issues: Issue[]; bodyHtml: string } & Record<string, unknown>;

const contract = () => nodeRequire('./documentContract') as {
    getContract: (doc: unknown) => { parameters: Parameter[]; sections?: Array<{ condition?: Rule }> };
    setPath: (target: Values, key: string, value: unknown) => void;
    prepareDocument: (doc: unknown, values: Values, overrides?: Record<string, unknown>) => Fill;
};
const template = () => nodeRequire('./documentTemplate') as {
    listPlaceholders: (body: string) => Array<{ key: string; kind: 'value' | 'list' | 'condition' }>;
};

/** The download routes' `placeholders` (routes/studioDocuments.js GET /:id/pdf, /:id/pptx). */
export const DOWNLOAD_PLACEHOLDERS = 'placeholders is 1 to print a value nobody gave as its label in brackets.';

/**
 * Whether a download prints open values as [Label]: a template always (it keeps no sample values), a document when
 * the reader asked (placeholders=1: the Documents viewer shows it that way).
 */
export function printsGaps(req: { query?: Record<string, unknown> } | null | undefined, doc: { kind?: unknown }): boolean {
    return doc.kind === 'template' || req?.query?.placeholders === '1';
}

/** What a missing value prints as: its label in brackets. */
export function placeholderText(field: Field): string {
    return `[${String(field.label || field.key).trim() || field.key}]`;
}

/** Whether `values` holds something for this dotted key (null and '' are nothing). */
function hasValue(values: Values, key: string): boolean {
    let cur: unknown = values;
    for (const part of key.split('.')) {
        if (!cur || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return false;
        cur = (cur as Values)[part];
    }
    return cur !== null && cur !== undefined && cur !== '';
}

/**
 * A nested copy of the values, as prepareDocument reads them: a flat stored
 * key ("client.name") is written as client.name, so a label written next to it
 * ("client.city") lands in the same object instead of replacing it. Deep
 * enough that writing a placeholder never touches the caller's values.
 */
function copyValues(values: unknown): Values {
    const out: Values = {};
    if (!values || typeof values !== 'object' || Array.isArray(values)) return out;
    for (const [key, value] of Object.entries(values)) contract().setPath(out, key, structuredClone(value));
    return out;
}

/** The keys a section rule reads (all/any included): a label there would decide the section. */
function ruleKeys(sections: Array<{ condition?: Rule }> = []): Set<string> {
    const keys = new Set<string>();
    const walk = (rule: Rule): void => {
        if (!rule) return;
        if (rule.parameter) keys.add(rule.parameter);
        for (const r of rule.all || rule.any || []) walk(r);
    };
    for (const s of sections) walk(s.condition);
    return keys;
}

/**
 * The values with a bracketed label for every value or list the body prints
 * and nobody gave, and the keys that got one. A yes/no value and a value that
 * only a section rule reads stay missing: a label would decide them.
 */
export function templatePreviewValues(doc: { bodyHtml?: string }, values: unknown): { values: Values; filled: string[] } {
    const out = copyValues(values);
    const filled: string[] = [];
    const { parameters: list, sections } = contract().getContract(doc);
    const parameters = new Map(list.map((p) => [p.key, p]));
    const decides = ruleKeys(sections);
    for (const shown of template().listPlaceholders(doc.bodyHtml || '')) {
        const p = parameters.get(shown.key);
        if (!p || shown.kind === 'condition' || p.type === 'boolean' || decides.has(p.key) || hasValue(out, p.key)) continue;
        const value = shown.kind === 'list'
            ? [Object.fromEntries((p.fields || []).map((f) => [f.key, placeholderText(f)]))]
            : placeholderText(p);
        contract().setPath(out, p.key, value);
        filled.push(p.key);
    }
    return { values: out, filled };
}

/** Whether an issue is a gap a template may print with: a required value, an open section, a placeholder's type. */
function isTemplateGap(issue: Issue, filled: string[]): boolean {
    if (issue.code === 'required' || issue.code === 'section_unresolved') return true;
    if (issue.code !== 'type' || !issue.key) return false;
    return filled.some((k) => issue.key === k || issue.key!.startsWith(`${k}[`));
}

/** The fill with the template's gaps no longer counted as problems; anything else still refuses. */
export function tolerateTemplateGaps<F extends Fill>(fill: F, filled: string[]): F {
    const issues = fill.issues.filter((i) => !isTemplateGap(i, filled));
    return { ...fill, issues, valid: issues.length === 0 };
}

/** prepareDocument for a template's download: gaps printed as labels, and not refused. */
export function prepareTemplateForDownload(doc: { bodyHtml?: string }, values: unknown, overrides: Record<string, unknown> = {}): Fill {
    const preview = templatePreviewValues(doc, values);
    return tolerateTemplateGaps(contract().prepareDocument(doc, preview.values, overrides), preview.filled);
}
