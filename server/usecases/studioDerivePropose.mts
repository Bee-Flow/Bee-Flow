/**
 * "Propose rules" for a table's derive rules: read a spread of the values of ONE field, ask the
 * organisation's fast-tier model for rules that find the properties in them, check what comes
 * back, and measure it on a wider sample (appStudio/derive/derivePropose.mts holds the schema,
 * the prompt and the checks). NOTHING IS STORED: the rules go back to the editor as a proposal.
 *
 * What leaves the server: at most MAX_PROMPT_VALUES values of that one field, to the model the
 * organisation configured for its fast tier, and nowhere else. No log line and no error message
 * holds a value.
 */

import { createRequire } from 'node:module';
import { compileDerive } from '../appStudio/derive/deriveCompile.mts';
import { MAX_PROMPT_VALUES, PROPOSE_TOOL, buildProposeMessages, parseProposal, tableWith, type ProposedField } from '../appStudio/derive/derivePropose.mts';
import { distinctValues, type RowsDeps } from '../appStudio/derive/deriveRows.mts';
import { fillOf } from '../appStudio/derive/deriveTry.mts';
import { deriveTargets, hasStoredColumn, type DeriveRule, type DeriveTable } from '../appStudio/derive/deriveShape.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };
const log = nodeRequire('../telemetry/log') as { warn: (m: string) => void };

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };
type Message = { role: 'system' | 'user'; content: string };

/** Different values the proposal is measured on, and the rows looked at to find them. */
export const EVALUATE_VALUES = 2000;
export const SCAN_ROWS = 20_000;
const MAX_TOKENS = 4000;
const SOURCE_TYPES: readonly string[] = ['text', 'richtext', 'select'];

export type ProposeBody = { from: string; goal?: string; targets?: string[]; unmatched?: string[] };
export type Proposed = {
    rules: DeriveRule[];
    /** Fields the rules need that the table does not have. */
    fields: ProposedField[];
    /** Per target field: the share of the sampled values that got a value, 0 to 1. */
    fill: Record<string, number>;
    /** Different values the fill was measured on. */
    sampled: number;
};

export type ProposeDeps = RowsDeps & {
    resolveModel?: (who: { userOrgId: string | null; userId: string }) => Promise<string | null>;
    chat?: (modelId: string, messages: Message[], tool: typeof PROPOSE_TOOL, options: Record<string, unknown>) => Promise<{ structured?: unknown; usage?: unknown } | null>;
    logUsage?: (call: Record<string, unknown>) => void;
    now?: () => number;
};

function seams(deps: ProposeDeps): Required<Pick<ProposeDeps, 'resolveModel' | 'chat' | 'logUsage' | 'now'>> {
    return {
        resolveModel: deps.resolveModel || ((who) => (nodeRequire('../core/llm/modelResolver.js') as { resolveModelForTier: (t: string, w: unknown) => Promise<string | null> }).resolveModelForTier('tier:fast', { ...who, fallbackTier: 'fast' })),
        chat: deps.chat || ((modelId, messages, tool, options) => (nodeRequire('../core/llm/llmClient.js') as { chatForcedTool: NonNullable<ProposeDeps['chat']> }).chatForcedTool(modelId, messages, tool, options)),
        logUsage: deps.logUsage || ((call) => (nodeRequire('../core/llm/surfaceUsage.js') as { logSurfaceUsage: (c: unknown) => void }).logSurfaceUsage(call)),
        now: deps.now || Date.now,
    };
}

/** The share of `values` each target gets a value for, with the rules run as they would be on rows. */
async function fillOn(table: DeriveTable, rules: DeriveRule[], from: string, values: string[]): Promise<Record<string, number>> {
    const derive = compileDerive(table, { rules });
    const rows = [];
    for (let at = 0; at < values.length; at += 1000) {
        rows.push(...(await derive.run(values.slice(at, at + 1000).map((value) => ({ [from]: value })))).rows);
    }
    return fillOf(rows, deriveTargets(rules));
}

/** The source field of a proposal: a stored text field of the table. */
function sourceOf(table: DeriveTable, from: string) {
    const source = (table.fields || []).find((field) => field.key === from);
    if (!source || !hasStoredColumn(source) || !SOURCE_TYPES.includes(source.type || 'text')) {
        throw new HttpError(400, 'bad_source', 'from is the key of a text field of this table.');
    }
    return source;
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

/** Ask for rules that fill fields from the values of `body.from`. Throws an HttpError the owner can read. */
export async function proposeRules(ctx: { app: App; model: Model; table: DeriveTable }, body: ProposeBody, who: { userId: string }, deps: ProposeDeps = {}): Promise<Proposed> {
    const { app, model, table } = ctx;
    const source = sourceOf(table, body.from);
    const values = await distinctValues(app, table, source, { limit: EVALUATE_VALUES, scan: SCAN_ROWS }, deps);
    if (!values.length) throw new HttpError(409, 'no_values', 'This field has no values yet to find rules in.');
    const messages = buildProposeMessages({ table, from: body.from, values: values.slice(0, MAX_PROMPT_VALUES), goal: body.goal, targets: body.targets, unmatched: body.unmatched });
    const structured = await ask(messages, { userOrgId: app.organizationId || null, userId: who.userId }, `${app.id}/${table.id}`, seams(deps));
    const tables = ((model.tables || []) as DeriveTable[]).filter((t) => t && typeof t.id === 'string');
    const parsed = parseProposal(structured, { table, from: body.from, validate: { tablesById: new Map(tables.map((t) => [t.id, t])), connectors: model.connectors } });
    if (!parsed || !parsed.rules.length) {
        throw new HttpError(502, 'ai_unusable', 'The model did not return rules that can run. Try again, or say more precisely what to find.');
    }
    return {
        rules: parsed.rules,
        fields: parsed.fields,
        fill: await fillOn(tableWith(table, parsed.fields), parsed.rules, body.from, values),
        sampled: values.length,
    };
}
