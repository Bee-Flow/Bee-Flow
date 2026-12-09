/**
 * "Propose rules" for a table's derive rules: read a spread of the values of ONE field, ask the
 * organisation's fast-tier model for rules that find the properties in them, check what comes
 * back, and measure it on a wider sample. The thinking tier answers (else the smart, else the fast one):
 * a proposal is asked for once per column, and a weak one costs the person far more than the call (appStudio/derive/derivePropose.mts holds the schema,
 * the prompt and the checks). NOTHING IS STORED: the rules go back to the editor as a proposal.
 *
 * SAMPLE ROWS. A table that is new or still empty has no values to read: the caller may send
 * `rows` (objects of field values, as a try takes them) and the values of `from` in them are the
 * sample instead. With rows, `from` may also be a field the designer has not saved yet.
 *
 * WHAT COMES BACK, per field: `fill`, the share of the sampled values the rules found something
 * in; `notFound`, how many they found nothing in and a few of those values (what the editor's
 * "improve" sends back as `unmatched`); and `dropped`, the rules of the answer that were left
 * out, each with its field, kind and why.
 *
 * MODES. `ai` (the default) asks for declarative rules; `static` chooses fixed rules from the
 * values, no model asked (derive/deriveStatic.mts); `formula` asks for one split formula (a
 * `formula` rule, derive/deriveFormulaPropose.mts), measured on the values: a formula that fills
 * nothing, or that fails on more than half of them, is asked for once more with what went wrong.
 *
 * HOW MANY VALUES. The different values of the field are read from up to STUDIO_DERIVE_SCAN_ROWS
 * rows (default 500,000), at most STUDIO_DERIVE_EVALUATE_VALUES of them (default 50,000); 0 is no
 * limit. All of them are profiled and the proposal is measured on all of them; the prompt quotes
 * a spread of MAX_PROMPT_VALUES.
 *
 * What leaves the server: at most MAX_PROMPT_VALUES values of that one field and a count of the
 * words and units in the values read (derive/deriveProfile.mts), to the model the
 * organisation configured for its fast tier, and nowhere else. No log line and no error message
 * holds a value.
 */

import { createRequire } from 'node:module';
import { compileDerive } from '../appStudio/derive/deriveCompile.mts';
import { MAX_UNMATCHED, PROPOSE_TOOL, buildProposeMessages, parseProposal, tableWith, type DroppedRule, type ProposeInput, type ProposedField } from '../appStudio/derive/derivePropose.mts';
import { PROPOSE_FORMULA_TOOL, buildFormulaMessages, parseFormulaProposal } from '../appStudio/derive/deriveFormulaPropose.mts';
import { distinctValues, type RowsDeps } from '../appStudio/derive/deriveRows.mts';
import { staticAnswer } from '../appStudio/derive/deriveStatic.mts';
import { fillOf } from '../appStudio/derive/deriveTry.mts';
import { deriveTargets, hasStoredColumn, type DeriveField, type DeriveRule, type DeriveTable, type Obj } from '../appStudio/derive/deriveShape.mts';
import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };
const log = nodeRequire('../telemetry/log') as { warn: (m: string) => void };

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };
type Message = { role: 'system' | 'user'; content: string };
type Tool = typeof PROPOSE_TOOL | typeof PROPOSE_FORMULA_TOOL;
type Parsed = ReturnType<typeof parseProposal>;
type Who = { userOrgId: string | null; userId: string };

/** Different values the proposal is measured on, and the rows looked at to find them (defaults; see the header). */
export const EVALUATE_VALUES = 50_000;
export const SCAN_ROWS = 500_000;

/** The limits as configured now: STUDIO_DERIVE_EVALUATE_VALUES and STUDIO_DERIVE_SCAN_ROWS, 0 = no limit. */
export function readLimits(): { values: number; scan: number } {
    const values = envInt('STUDIO_DERIVE_EVALUATE_VALUES', EVALUATE_VALUES, { min: 0 });
    const scan = envInt('STUDIO_DERIVE_SCAN_ROWS', SCAN_ROWS, { min: 0 });
    return { values: values || Number.POSITIVE_INFINITY, scan: scan || Number.POSITIVE_INFINITY };
}
/** Room for the answer and for the thinking before it (a thinking model spends tokens on both). */
const MAX_TOKENS = 16_000;
const SOURCE_TYPES: readonly string[] = ['text', 'richtext', 'select'];

/** `mode`: 'ai' (the default) asks the model for rules; 'static' chooses fixed rules from the values alone; 'formula' asks for one split formula. */
export type ProposeBody = { from: string; goal?: string; targets?: string[]; unmatched?: string[]; rows?: Obj[]; mode?: 'ai' | 'static' | 'formula' };
/** Per target field: how many sampled values the rules found nothing in, and the first of them. */
export type NotFound = { count: number; values: string[] };
export type Proposed = {
    rules: DeriveRule[];
    /** Fields the rules need that the table does not have (a select or multiselect with its options). */
    fields: ProposedField[];
    /** Per target field: the share of the sampled values that got a value, 0 to 1. */
    fill: Record<string, number>;
    /** Per target field: the sampled values that got nothing. */
    notFound: Record<string, NotFound>;
    /** Rules of the answer that were left out, with their field and why. */
    dropped: DroppedRule[];
    /** Different values the fill was measured on. */
    sampled: number;
};

export type ProposeDeps = RowsDeps & {
    resolveModel?: (who: { userOrgId: string | null; userId: string }) => Promise<string | null>;
    chat?: (modelId: string, messages: Message[], tool: Tool, options: Record<string, unknown>) => Promise<{ structured?: unknown; usage?: unknown } | null>;
    logUsage?: (call: Record<string, unknown>) => void;
    now?: () => number;
};

/**
 * The thinking tier answers, else the smart one, else the fast one: a proposal is asked for once
 * per column, and reasoning about how a whole column is built is what makes its rules right.
 */
async function defaultModel(who: { userOrgId: string | null; userId: string }): Promise<string | null> {
    const { resolveModelForTier } = nodeRequire('../core/llm/modelResolver.js') as { resolveModelForTier: (t: string, w: unknown) => Promise<string | null> };
    return (await resolveModelForTier('tier:thinking', { ...who, fallbackTier: 'smart' })) || resolveModelForTier('tier:fast', { ...who, fallbackTier: 'fast' });
}

function seams(deps: ProposeDeps): Required<Pick<ProposeDeps, 'resolveModel' | 'chat' | 'logUsage' | 'now'>> {
    return {
        resolveModel: deps.resolveModel || defaultModel,
        chat: deps.chat || ((modelId, messages, tool, options) => (nodeRequire('../core/llm/llmClient.js') as { chatForcedTool: NonNullable<ProposeDeps['chat']> }).chatForcedTool(modelId, messages, tool, options)),
        logUsage: deps.logUsage || ((call) => (nodeRequire('../core/llm/surfaceUsage.js') as { logSurfaceUsage: (c: unknown) => void }).logSurfaceUsage(call)),
        now: deps.now || Date.now,
    };
}

const isEmpty = (v: unknown): boolean => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

type Measured = Pick<Proposed, 'fill' | 'notFound'> & { errors: number };

/** Per target: the share of `values` it gets a value for, and the values it gets none for, with the rules run as they would be on rows. */
async function measure(table: DeriveTable, rules: DeriveRule[], from: string, values: string[]): Promise<Measured> {
    const derive = compileDerive(table, { rules });
    const rows: Obj[] = [];
    let errors = 0;
    for (let at = 0; at < values.length; at += 1000) {
        const out = await derive.run(values.slice(at, at + 1000).map((value) => ({ [from]: value })));
        rows.push(...out.rows);
        errors += out.errors;
    }
    const targets = deriveTargets(rules);
    const notFound: Record<string, NotFound> = {};
    for (const t of targets) {
        const missed = values.filter((_v, i) => isEmpty(rows[i]?.[t]));
        notFound[t] = { count: missed.length, values: missed.slice(0, MAX_UNMATCHED) };
    }
    return { fill: fillOf(rows, targets), notFound, errors };
}

const isLower = (ch: string): boolean => ch >= 'a' && ch <= 'z';
/** A key as the data model takes it (plain string checks: `from` is request text). */
const isKeyText = (k: string): boolean => k.length > 0 && k.length <= 63 && isLower(k[0]) && [...k].every((ch) => isLower(ch) || (ch >= '0' && ch <= '9') || ch === '_');

/** The source field of a proposal: a stored text field of the table; with sample rows also a field not saved yet. */
function sourceOf(table: DeriveTable, from: string, sampled: boolean): DeriveField {
    const source = (table.fields || []).find((field) => field.key === from);
    if (!source && sampled && isKeyText(from)) return { key: from, name: from, type: 'text' };
    if (!source || !hasStoredColumn(source) || !SOURCE_TYPES.includes(source.type || 'text')) {
        throw new HttpError(400, 'bad_source', 'from is the key of a text field of this table.');
    }
    return source;
}

/** The different values of `from` in the caller's sample rows, at most `limit`. */
function valuesOfRows(rows: Obj[], from: string, limit: number): string[] {
    const seen = new Set<string>();
    for (const row of rows) {
        const v = row && typeof row === 'object' ? row[from] : null;
        if (v === null || v === undefined || typeof v === 'object') continue;
        const text = String(v).trim();
        if (text) seen.add(text);
        if (seen.size >= limit) break;
    }
    return [...seen];
}

/** Ask the fast-tier model; its usage is logged, and its failure is a 502 that holds nothing of the prompt. */
async function ask(messages: Message[], who: Who, where: string, s: ReturnType<typeof seams>, tool: Tool = PROPOSE_TOOL): Promise<unknown> {
    const modelId = await s.resolveModel(who).catch(() => null);
    if (!modelId) throw new HttpError(503, 'no_model', 'No AI model is configured for this workspace.');
    const startedAt = s.now();
    try {
        const result = await s.chat(modelId, messages, tool, { maxTokens: MAX_TOKENS, temperature: 0.2 });
        s.logUsage({ source: 'studio_derive_propose', userId: who.userId, orgId: who.userOrgId, model: modelId, usage: result?.usage, startedAt, agentName: 'studio-derive-ai' });
        return result?.structured ?? null;
    } catch (e) {
        // The provider's own words can quote the prompt: only what kind of failure it was is logged.
        const failure = e as { status?: unknown; code?: unknown };
        log.warn(`[derive] propose for ${where}: the model call failed (${String(failure?.status || failure?.code || 'error')})`);
        throw new HttpError(502, 'ai_failed', 'The AI model did not answer. Try again in a moment.');
    }
}

/** Why an answer held no rule, for the log: counts and our own reasons, never a value. */
function whyNone(parsed: Parsed): string {
    if (!parsed) return 'no proposal in the answer';
    if (!parsed.dropped.length) return 'the answer held no rules';
    return `${parsed.dropped.length} left out: ${[...new Set(parsed.dropped.map((d) => d.reason))].slice(0, 3).join(' ')}`;
}

/** What the second ask adds: the answer held no rule that can run, and why. */
function retryNote(parsed: Parsed): string {
    const reasons = parsed ? [...new Set(parsed.dropped.map((d) => `- ${d.target || '?'} (${d.kind || '?'}): ${d.reason}`))].slice(0, 10) : [];
    return [
        'Your answer held no rule that can run. Call propose_derive_rules again with at least one rule in `rules` for each field you list in `fields`.',
        reasons.length ? `The rules left out, and why:\n${reasons.join('\n')}` : 'It held no rules at all.',
    ].join('\n');
}

/** Ask, and when the answer holds no rule that can run, ask once more, told what was wrong. */
async function askParsed(messages: Message[], who: Who, where: string, deps: ProposeDeps, parse: (structured: unknown) => Parsed): Promise<Parsed> {
    const first = parse(await ask(messages, who, where, seams(deps)));
    if (first && first.rules.length) return first;
    // A model now and then answers with the fields and no rule.
    log.warn(`[derive] propose for ${where}: no rule could run (${whyNone(first)}), asking once more`);
    return parse(await ask([...messages, { role: 'user', content: retryNote(first) }], who, where, seams(deps)));
}

/** A formula that ran but fills nothing on the values, or fails on more than half of them. */
const weak = (m: Measured, n: number): boolean => Object.values(m.fill).every((share) => share === 0) || m.errors > n / 2;

/** What the second ask for a formula adds: why the first could not be used (counts and our own reasons, and values it found nothing in). */
function formulaNote(parsed: Parsed, measured: Measured | null, n: number): string {
    if (!measured) {
        const reasons = [...new Set((parsed?.dropped || []).map((d) => `- ${d.reason}`))].slice(0, 5);
        return ['Your answer held no formula that can run. Call propose_split_formula again with a formula and the fields it fills.', reasons.length ? `Why:\n${reasons.join('\n')}` : ''].join('\n');
    }
    const missed = Object.values(measured.notFound)[0]?.values.slice(0, 10) || [];
    return [
        measured.errors > n / 2 ? `Your formula failed on ${measured.errors} of ${n} values.` : 'Your formula filled no field on any of the values.',
        'Call propose_split_formula again with a formula that finds the fields in text built like the samples.',
        missed.length ? `It found nothing in these values:\n<unmatched_values>\n${missed.join('\n')}\n</unmatched_values>` : '',
    ].join('\n');
}

type Ask = { messages: Message[]; who: Who; where: string; deps: ProposeDeps; n: number };
type Answer = { parsed: Parsed; measured: Measured | null };

/** Ask for a formula, measure it, and ask once more when it cannot run or does too little; a weak formula that runs beats none. */
async function askFormula(q: Ask, parse: (structured: unknown) => Parsed, measureOf: (p: NonNullable<Parsed>) => Promise<Measured>): Promise<Answer> {
    const first = parse(await ask(q.messages, q.who, q.where, seams(q.deps), PROPOSE_FORMULA_TOOL));
    const measured = first && first.rules.length ? await measureOf(first) : null;
    if (first && measured && !weak(measured, q.n)) return { parsed: first, measured };
    log.warn(`[derive] propose for ${q.where}: the formula ${measured ? 'did too little' : `could not run (${whyNone(first)})`}, asking once more`);
    const second = parse(await ask([...q.messages, { role: 'user', content: formulaNote(first, measured, q.n) }], q.who, q.where, seams(q.deps), PROPOSE_FORMULA_TOOL));
    if (second && second.rules.length) return { parsed: second, measured: await measureOf(second) };
    return measured ? { parsed: first, measured } : { parsed: second, measured: null };
}

/** The error for a second answer that again held no rule that can run, with our reasons. */
function unusable(parsed: Parsed, where: string): Error {
    log.warn(`[derive] propose for ${where}: again no rule could run (${whyNone(parsed)})`);
    const reasons = [...new Set((parsed?.dropped || []).map((d) => d.reason))].slice(0, 3);
    return new HttpError(502, 'ai_unusable', `The model did not return rules that can run${reasons.length ? ` (${reasons.join(' ')})` : ''}. Try again, or say more precisely what to find.`);
}

/** The fixed rules for the values, no model asked; a 409 when nothing in them recurs. */
function staticParsed(parse: (structured: unknown) => Parsed, values: string[], table: DeriveTable): Parsed {
    const parsed = parse(staticAnswer(values, (table.fields || []).map((f) => f.key)));
    if (!parsed || !parsed.rules.length) {
        throw new HttpError(409, 'nothing_recurs', 'No maker, code, unit or recurring word was found in this column. Ask the AI instead, or add a field by hand.');
    }
    return parsed;
}

type Source = { table: DeriveTable; values: string[] };

/** The table with the source (an unsaved one joins it) and the different values of the source. */
async function sourceValues(ctx: { app: App; table: DeriveTable }, body: ProposeBody, deps: ProposeDeps): Promise<Source> {
    const sampled = Array.isArray(body.rows) && body.rows.length > 0;
    const source = sourceOf(ctx.table, body.from, sampled);
    // A source not saved yet joins the table for the checks and the measuring, as a draft field does in a try.
    const table = (ctx.table.fields || []).includes(source) ? ctx.table : { ...ctx.table, fields: [...(ctx.table.fields || []), source] };
    const limits = readLimits();
    const values = sampled ? valuesOfRows(body.rows as Obj[], body.from, limits.values) : await distinctValues(ctx.app, table, source, { limit: limits.values, scan: limits.scan }, deps);
    if (!values.length) throw new HttpError(409, 'no_values', 'This field has no values yet to find rules in.');
    return { table, values };
}

/** The answer of the mode the body asks for, measured on the values. */
async function answerOf(ctx: { app: App; model: Model }, src: Source, body: ProposeBody, who: { userId: string }, deps: ProposeDeps): Promise<Answer> {
    const { app, model } = ctx;
    const { table, values } = src;
    const tables = ((model.tables || []) as DeriveTable[]).filter((t) => t && typeof t.id === 'string');
    const check = { table, from: body.from, validate: { tablesById: new Map(tables.map((t) => [t.id, t])), connectors: model.connectors } };
    const where = `${app.id}/${table.id}`;
    const input: ProposeInput = { table, from: body.from, values, goal: body.goal, targets: body.targets, unmatched: body.unmatched };
    const asker = { userOrgId: app.organizationId || null, userId: who.userId };
    if (body.mode === 'formula') {
        const measureOf = (p: NonNullable<Parsed>) => measure(tableWith(table, p.fields), p.rules, body.from, values);
        return askFormula({ messages: buildFormulaMessages(input), who: asker, where, deps, n: values.length }, (st) => parseFormulaProposal(st, check), measureOf);
    }
    const parse = (structured: unknown) => parseProposal(structured, check);
    const parsed = body.mode === 'static' ? staticParsed(parse, values, table) : await askParsed(buildProposeMessages(input), asker, where, deps, parse);
    return { parsed, measured: null };
}

/** Ask for rules that fill fields from the values of `body.from`. Throws an HttpError the owner can read. */
export async function proposeRules(ctx: { app: App; model: Model; table: DeriveTable }, body: ProposeBody, who: { userId: string }, deps: ProposeDeps = {}): Promise<Proposed> {
    const src = await sourceValues(ctx, body, deps);
    const { parsed, measured } = await answerOf(ctx, src, body, who, deps);
    if (!parsed || !parsed.rules.length) throw unusable(parsed, `${ctx.app.id}/${src.table.id}`);
    const { fill, notFound } = measured || await measure(tableWith(src.table, parsed.fields), parsed.rules, body.from, src.values);
    return { rules: parsed.rules, fields: parsed.fields, fill, notFound, dropped: parsed.dropped, sampled: src.values.length };
}
