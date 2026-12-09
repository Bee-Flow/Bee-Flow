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
 * What leaves the server: at most MAX_PROMPT_VALUES values of that one field and a count of the
 * words and units in the values read (derive/deriveProfile.mts), to the model the
 * organisation configured for its fast tier, and nowhere else. No log line and no error message
 * holds a value.
 */

import { createRequire } from 'node:module';
import { compileDerive } from '../appStudio/derive/deriveCompile.mts';
import { MAX_UNMATCHED, PROPOSE_TOOL, buildProposeMessages, parseProposal, tableWith, type DroppedRule, type ProposedField } from '../appStudio/derive/derivePropose.mts';
import { distinctValues, type RowsDeps } from '../appStudio/derive/deriveRows.mts';
import { staticAnswer } from '../appStudio/derive/deriveStatic.mts';
import { fillOf } from '../appStudio/derive/deriveTry.mts';
import { deriveTargets, hasStoredColumn, type DeriveField, type DeriveRule, type DeriveTable, type Obj } from '../appStudio/derive/deriveShape.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };
const log = nodeRequire('../telemetry/log') as { warn: (m: string) => void };

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };
type Message = { role: 'system' | 'user'; content: string };

/** Different values the proposal is measured on, and the rows looked at to find them. */
export const EVALUATE_VALUES = 2000;
export const SCAN_ROWS = 20_000;
/** Room for the answer and for the thinking before it (a thinking model spends tokens on both). */
const MAX_TOKENS = 16_000;
const SOURCE_TYPES: readonly string[] = ['text', 'richtext', 'select'];

/** `mode`: 'ai' (the default) asks the model; 'static' chooses fixed rules from the values alone (derive/deriveStatic.mts). */
export type ProposeBody = { from: string; goal?: string; targets?: string[]; unmatched?: string[]; rows?: Obj[]; mode?: 'ai' | 'static' };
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
    chat?: (modelId: string, messages: Message[], tool: typeof PROPOSE_TOOL, options: Record<string, unknown>) => Promise<{ structured?: unknown; usage?: unknown } | null>;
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

/** Per target: the share of `values` it gets a value for, and the values it gets none for, with the rules run as they would be on rows. */
async function measure(table: DeriveTable, rules: DeriveRule[], from: string, values: string[]): Promise<Pick<Proposed, 'fill' | 'notFound'>> {
    const derive = compileDerive(table, { rules });
    const rows: Obj[] = [];
    for (let at = 0; at < values.length; at += 1000) {
        rows.push(...(await derive.run(values.slice(at, at + 1000).map((value) => ({ [from]: value })))).rows);
    }
    const targets = deriveTargets(rules);
    const notFound: Record<string, NotFound> = {};
    for (const t of targets) {
        const missed = values.filter((_v, i) => isEmpty(rows[i]?.[t]));
        notFound[t] = { count: missed.length, values: missed.slice(0, MAX_UNMATCHED) };
    }
    return { fill: fillOf(rows, targets), notFound };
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
async function ask(messages: Message[], who: { userOrgId: string | null; userId: string }, where: string, s: ReturnType<typeof seams>): Promise<unknown> {
    const modelId = await s.resolveModel(who).catch(() => null);
    if (!modelId) throw new HttpError(503, 'no_model', 'No AI model is configured for this workspace.');
    const startedAt = s.now();
    try {
        const result = await s.chat(modelId, messages, PROPOSE_TOOL, { maxTokens: MAX_TOKENS, temperature: 0.2 });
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
function whyNone(parsed: ReturnType<typeof parseProposal>): string {
    if (!parsed) return 'no proposal in the answer';
    if (!parsed.dropped.length) return 'the answer held no rules';
    return `${parsed.dropped.length} left out: ${[...new Set(parsed.dropped.map((d) => d.reason))].slice(0, 3).join(' ')}`;
}

/** What the second ask adds: the answer held no rule that can run, and why. */
function retryNote(parsed: ReturnType<typeof parseProposal>): string {
    const reasons = parsed ? [...new Set(parsed.dropped.map((d) => `- ${d.target || '?'} (${d.kind || '?'}): ${d.reason}`))].slice(0, 10) : [];
    return [
        'Your answer held no rule that can run. Call propose_derive_rules again with at least one rule in `rules` for each field you list in `fields`.',
        reasons.length ? `The rules left out, and why:\n${reasons.join('\n')}` : 'It held no rules at all.',
    ].join('\n');
}

/** Ask, and when the answer holds no rule that can run, ask once more, told what was wrong. */
async function askParsed(messages: Message[], who: { userOrgId: string | null; userId: string }, where: string, deps: ProposeDeps, parse: (structured: unknown) => ReturnType<typeof parseProposal>): Promise<ReturnType<typeof parseProposal>> {
    const first = parse(await ask(messages, who, where, seams(deps)));
    if (first && first.rules.length) return first;
    // A model now and then answers with the fields and no rule.
    log.warn(`[derive] propose for ${where}: no rule could run (${whyNone(first)}), asking once more`);
    return parse(await ask([...messages, { role: 'user', content: retryNote(first) }], who, where, seams(deps)));
}

/** The error for a second answer that again held no rule that can run, with our reasons. */
function unusable(parsed: ReturnType<typeof parseProposal>, where: string): Error {
    log.warn(`[derive] propose for ${where}: again no rule could run (${whyNone(parsed)})`);
    const reasons = [...new Set((parsed?.dropped || []).map((d) => d.reason))].slice(0, 3);
    return new HttpError(502, 'ai_unusable', `The model did not return rules that can run${reasons.length ? ` (${reasons.join(' ')})` : ''}. Try again, or say more precisely what to find.`);
}

/** The fixed rules for the values, no model asked; a 409 when nothing in them recurs. */
function staticParsed(parse: (structured: unknown) => ReturnType<typeof parseProposal>, values: string[], table: DeriveTable): ReturnType<typeof parseProposal> {
    const parsed = parse(staticAnswer(values, (table.fields || []).map((f) => f.key)));
    if (!parsed || !parsed.rules.length) {
        throw new HttpError(409, 'nothing_recurs', 'No maker, code, unit or recurring word was found in this column. Ask the AI instead, or add a field by hand.');
    }
    return parsed;
}

/** Ask for rules that fill fields from the values of `body.from`. Throws an HttpError the owner can read. */
export async function proposeRules(ctx: { app: App; model: Model; table: DeriveTable }, body: ProposeBody, who: { userId: string }, deps: ProposeDeps = {}): Promise<Proposed> {
    const { app, model } = ctx;
    const sampled = Array.isArray(body.rows) && body.rows.length > 0;
    const source = sourceOf(ctx.table, body.from, sampled);
    // A source not saved yet joins the table for the checks and the measuring, as a draft field does in a try.
    const table = (ctx.table.fields || []).includes(source) ? ctx.table : { ...ctx.table, fields: [...(ctx.table.fields || []), source] };
    const values = sampled ? valuesOfRows(body.rows as Obj[], body.from, EVALUATE_VALUES) : await distinctValues(app, table, source, { limit: EVALUATE_VALUES, scan: SCAN_ROWS }, deps);
    if (!values.length) throw new HttpError(409, 'no_values', 'This field has no values yet to find rules in.');
    const tables = ((model.tables || []) as DeriveTable[]).filter((t) => t && typeof t.id === 'string');
    const parse = (structured: unknown) => parseProposal(structured, { table, from: body.from, validate: { tablesById: new Map(tables.map((t) => [t.id, t])), connectors: model.connectors } });
    const where = `${app.id}/${table.id}`;
    const parsed = body.mode === 'static' ? staticParsed(parse, values, table)
        : await askParsed(buildProposeMessages({ table, from: body.from, values, goal: body.goal, targets: body.targets, unmatched: body.unmatched }),
            { userOrgId: app.organizationId || null, userId: who.userId }, where, deps, parse);
    if (!parsed || !parsed.rules.length) throw unusable(parsed, where);
    return {
        rules: parsed.rules,
        fields: parsed.fields,
        ...(await measure(tableWith(table, parsed.fields), parsed.rules, body.from, values)),
        dropped: parsed.dropped,
        sampled: values.length,
    };
}
