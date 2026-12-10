/**
 * The golden set run: every question (questions.mts) put to a model that has the App
 * Studio AI step's lookup_table tool over the bike shop price list (bikeShop.mts), the
 * answer checked against the oracle's, under a HARD token budget.
 *
 *   runGolden({ model, budget })   { results, passed, total, spent, budget, stopped }
 *
 * The model is a function (the script lookup-golden.mjs passes one over the Anthropic
 * API, a test passes a fake): it gets the system prompt, the turns so far and the tool,
 * and answers with text or tool calls plus the tokens it used. The tool is the real one
 * (aiTableLookup.buildTableLookupTools), so the prompt line, the parameters, the caps
 * and the answers are what a step gets.
 *
 * The budget is a ceiling, not a target: before each model call the run reserves a
 * generous estimate of that call (the characters it sends / 3, plus the most it may
 * answer); a call that would not fit is not made, and the run stops there with the
 * questions left counted as not run. After each call the tokens the model reports are
 * added; past the budget the run stops at once.
 */

import { createRequire } from 'node:module';
import type { GoldenQuestion } from './questions.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type ToolCall = { id: string; name: string; input: Obj };
export type Turn =
    | { role: 'user'; text: string }
    | { role: 'assistant'; text: string | null; toolCalls: ToolCall[] }
    | { role: 'tool'; results: Array<{ id: string; content: string }> };
export type ToolSpec = { name: string; description: string; parameters: Obj };
export type ModelReply = { text: string | null; toolCalls: ToolCall[]; usage: { input: number; output: number } };
export type GoldenModel = (req: { system: string; turns: Turn[]; tools: ToolSpec[]; maxOutput: number }) => Promise<ModelReply>;
export type QuestionResult = { id: string; kind: string; ok: boolean; answer: string | null; expect: GoldenQuestion['expect']; calls: number; tokens: number; error?: string };
export type GoldenReport = { results: QuestionResult[]; passed: number; total: number; spent: number; budget: number; stopped: string | null };

export const DEFAULT_MAX_TURNS = 4;
export const DEFAULT_MAX_OUTPUT = 600;
const CHARS_PER_TOKEN_ESTIMATE = 3;
const MAX_TOOL_RESULT_CHARS = 7500;

export class BudgetExceeded extends Error {
    constructor(message: string) { super(message); this.name = 'BudgetExceeded'; }
}

/** The token ledger of one run. */
export function tokenBudget(limit: number): { spent(): number; reserve(estimate: number): void; add(usage: { input: number; output: number }): void } {
    if (!Number.isInteger(limit) || limit <= 0) throw new Error('a positive whole token budget is required');
    let spent = 0;
    return {
        spent: () => spent,
        reserve(estimate) {
            if (spent + estimate > limit) throw new BudgetExceeded(`the next call may use ${estimate} tokens and ${limit - spent} of the budget are left`);
        },
        add(usage) {
            spent += Math.max(0, Number(usage.input) || 0) + Math.max(0, Number(usage.output) || 0);
            if (spent > limit) throw new BudgetExceeded(`the budget of ${limit} tokens is used (${spent})`);
        },
    };
}

const SYSTEM = 'You answer questions about a bike shop\'s price list. Look the answer up with the lookup_table tool; never guess a value. '
    + 'Answer in one or two sentences and give the exact values you found (codes, numbers, names). '
    + 'When a value is not stored for an item, say it is not found.';

function estimateTokens(system: string, turns: Turn[], tools: ToolSpec[], maxOutput: number): number {
    const chars = system.length + JSON.stringify(turns).length + JSON.stringify(tools).length;
    return Math.ceil(chars / CHARS_PER_TOKEN_ESTIMATE) + maxOutput;
}

type Tool = { def: { function: { name: string; description: string; parameters: Obj } }; execute(args?: Obj): Promise<Obj> };
type Shop = { model: { tables: unknown[] }; target: unknown };

async function lookupTool(shop: Shop, tableId: string): Promise<{ tool: Tool; promptLine: string }> {
    const ai = nodeRequire('../actionExecutor/aiTableLookup.mts') as {
        buildTableLookupTools(app: Obj, model: Obj, step: Obj, ctx: Obj, given: Obj): Promise<{ tools: Tool[]; promptLine: string }>;
    };
    const built = await ai.buildTableLookupTools({ id: 'golden', userId: 'owner' }, shop.model, { lookupTables: [tableId] }, { role: 'owner' }, { targetFor: async () => shop.target });
    return { tool: built.tools[0], promptLine: built.promptLine };
}

async function toolResults(tool: Tool, calls: ToolCall[]): Promise<Array<{ id: string; content: string }>> {
    const out: Array<{ id: string; content: string }> = [];
    for (const call of calls) {
        let result: Obj;
        if (call.name !== tool.def.function.name) result = { error: `no tool named ${call.name}` };
        else result = await tool.execute(call.input).catch((e: Error) => ({ error: e.message }));
        out.push({ id: call.id, content: JSON.stringify(result).slice(0, MAX_TOOL_RESULT_CHARS) });
    }
    return out;
}

type RunOpts = { model: GoldenModel; ledger: ReturnType<typeof tokenBudget>; maxTurns: number; maxOutput: number };

/** One question: the model looks up until it answers in text, or the turns run out. */
async function runQuestion(q: GoldenQuestion, shop: Shop, tableId: string, o: RunOpts): Promise<QuestionResult> {
    const { tool, promptLine } = await lookupTool(shop, tableId);
    const fn = tool.def.function;
    const tools: ToolSpec[] = [{ name: fn.name, description: fn.description, parameters: fn.parameters }];
    const system = SYSTEM + promptLine;
    const turns: Turn[] = [{ role: 'user', text: q.question }];
    const before = o.ledger.spent();
    let calls = 0;
    for (let turn = 0; turn <= o.maxTurns; turn++) {
        o.ledger.reserve(estimateTokens(system, turns, tools, o.maxOutput));
        const reply = await o.model({ system, turns, tools: turn < o.maxTurns ? tools : [], maxOutput: o.maxOutput });
        o.ledger.add(reply.usage);
        turns.push({ role: 'assistant', text: reply.text, toolCalls: reply.toolCalls });
        if (!reply.toolCalls.length) return finished(q, reply.text, calls, o.ledger.spent() - before);
        calls += reply.toolCalls.length;
        turns.push({ role: 'tool', results: await toolResults(tool, reply.toolCalls) });
    }
    return { ...finished(q, null, calls, o.ledger.spent() - before), error: 'no answer within the turns' };
}

function finished(q: GoldenQuestion, answer: string | null, calls: number, tokens: number): QuestionResult {
    const { answerMatches } = nodeRequire('./questions.mts') as typeof import('./questions.mts');
    return { id: q.id, kind: q.kind, ok: answerMatches(answer, q.expect), answer, expect: q.expect, calls, tokens };
}

export async function runGolden(opts: {
    model: GoldenModel; budget: number; only?: string[]; maxTurns?: number; maxOutput?: number;
    onResult?: (r: QuestionResult) => void;
}): Promise<GoldenReport> {
    const ledger = tokenBudget(opts.budget);
    const shopMod = nodeRequire('./bikeShop.mts') as typeof import('./bikeShop.mts');
    const { goldenQuestions } = nodeRequire('./questions.mts') as typeof import('./questions.mts');
    const shop = await shopMod.openBikeShop();
    const all = goldenQuestions(shop.rows);
    const questions = opts.only?.length ? all.filter((q) => opts.only?.includes(q.id)) : all;
    const run: RunOpts = { model: opts.model, ledger, maxTurns: opts.maxTurns ?? DEFAULT_MAX_TURNS, maxOutput: opts.maxOutput ?? DEFAULT_MAX_OUTPUT };
    const results: QuestionResult[] = [];
    let stopped: string | null = null;
    try {
        for (const q of questions) {
            try {
                results.push(await runQuestion(q, shop, shopMod.PRICE_LIST.id, run));
            } catch (e) {
                if (!(e instanceof BudgetExceeded)) throw e;
                stopped = e.message;
                break;
            }
            opts.onResult?.(results[results.length - 1]);
        }
    } finally {
        await shop.close();
    }
    return { results, passed: results.filter((r) => r.ok).length, total: questions.length, spent: ledger.spent(), budget: opts.budget, stopped };
}
