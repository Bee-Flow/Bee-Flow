/**
 * Driving one run (prompt x format x model) and scoring it. The model call is injected (`Complete`), so the same
 * code runs live, against a recording (replay) and in tests.
 */
import type { Complete, Msg, ToolCall } from './providers.mts';
import { errorText, type FormatSetup } from './formats.mts';
import { expectedTools, type EvalPrompt } from './prompts.mts';

export const MAX_REPAIRS = 2;
/** Rounds a run may spend on tools that are not an interface (a search, a file) before it stops. */
export const MAX_OTHER_ROUNDS = 3;

export interface Turn { text: string, toolCalls: ToolCall[], tokensIn: number, tokensOut: number, latencyMs: number }
export interface RunScore {
    /** A UI tool was called (the first turn that called one). */
    calledUi: boolean;
    tool: string | null;
    /** The model decided right: showed UI when it should, stayed text when it should. */
    decisionOk: boolean;
    /** Decision right and, for a UI prompt, the tool is one of the expected ones. */
    rightTool: boolean;
    /** The call passed validation/compile, after the repairs. Null when no UI tool was called. */
    valid: boolean | null;
    firstTryValid: boolean | null;
    repairs: number;
    tokensIn: number;
    tokensOut: number;
    latencyMs: number;
}
export interface RunRecord {
    promptId: string;
    format: string;
    model: string;
    turns: Turn[];
    score: RunScore;
    /** The validation errors of each failed attempt, for the report. */
    errors: string[];
    /** A run that stopped on a provider error or a missing recording. */
    failure: string | null;
}

export class BudgetStop extends Error {}

export interface Budget { maxTokens: number, maxCalls: number, tokens: number, calls: number }
export const newBudget = (maxTokens: number, maxCalls: number): Budget => ({ maxTokens, maxCalls, tokens: 0, calls: 0 });

function expectedTool(prompt: EvalPrompt, setup: FormatSetup, tool: string): boolean {
    if (setup.id === 'widgets' || setup.id === 'chat') return expectedTools(prompt, setup.id).includes(tool);
    return setup.uiTools.has(tool);
}

function emptyScore(): RunScore {
    return { calledUi: false, tool: null, decisionOk: false, rightTool: false, valid: null, firstTryValid: null, repairs: 0, tokensIn: 0, tokensOut: 0, latencyMs: 0 };
}

export async function driveRun(
    prompt: EvalPrompt, setup: FormatSetup, model: string, complete: Complete, options: { budget?: Budget, maxRepairs?: number } = {},
): Promise<RunRecord> {
    const maxRepairs = options.maxRepairs ?? MAX_REPAIRS;
    const ctx = setup.newContext();
    const messages: Msg[] = [{ role: 'user', text: prompt.text }];
    const turns: Turn[] = [];
    const errors: string[] = [];
    const score = emptyScore();
    let failure: string | null = null;
    let attempts = 0;
    let otherRounds = 0;

    try {
        for (;;) {
            const budget = options.budget;
            if (budget && (budget.calls >= budget.maxCalls || budget.tokens >= budget.maxTokens)) throw new BudgetStop('budget reached');
            const started = Date.now();
            const done = await complete(setup.system, messages, setup.tools);
            const latencyMs = done.latencyMs ?? Date.now() - started;
            turns.push({ text: done.text, toolCalls: done.toolCalls, tokensIn: done.tokensIn, tokensOut: done.tokensOut, latencyMs });
            if (budget) { budget.calls += 1; budget.tokens += done.tokensIn + done.tokensOut; }

            if (done.toolCalls.length === 0) break;
            messages.push({ role: 'assistant', text: done.text, toolCalls: done.toolCalls });
            let allOk = true;
            let uiInRound = false;
            for (const call of done.toolCalls) {
                const isUi = setup.uiTools.has(call.name);
                // A tool of the chat that shows nothing (a search, a file): it answers with a fixed text and the run goes on.
                const other = isUi ? undefined : setup.otherTools?.get(call.name);
                if (!score.calledUi && isUi) { score.calledUi = true; score.tool = call.name; }
                else if (!score.calledUi && score.tool === null) score.tool = call.name;
                if (other !== undefined) {
                    messages.push({ role: 'tool', id: call.id, name: call.name, content: other });
                    continue;
                }
                uiInRound = uiInRound || isUi;
                const result = isUi ? await setup.execute(call.name, call.args, ctx) : { ok: false, errors: [`Unknown tool "${call.name}".`] };
                if (isUi && attempts === 0 && score.firstTryValid === null) score.firstTryValid = result.ok;
                if (!result.ok) { allOk = false; errors.push(...result.errors.slice(0, 5)); }
                messages.push({
                    role: 'tool', id: call.id, name: call.name,
                    content: result.ok ? 'The interface is shown to the user. Do not repeat its content in text.' : errorText(result),
                });
            }
            if (allOk && !uiInRound) {
                otherRounds += 1;
                if (otherRounds > MAX_OTHER_ROUNDS) break;
                continue;
            }
            if (allOk) { score.valid = true; break; }
            attempts += 1;
            if (attempts > maxRepairs) { score.valid = false; break; }
            score.repairs = attempts;
        }
    } catch (err) {
        if (err instanceof BudgetStop) throw err;
        failure = (err as Error).message;
        if (score.calledUi && score.valid === null) score.valid = false;
    }

    score.tokensIn = turns.reduce((n, t) => n + t.tokensIn, 0);
    score.tokensOut = turns.reduce((n, t) => n + t.tokensOut, 0);
    score.latencyMs = turns.reduce((n, t) => n + t.latencyMs, 0);
    score.decisionOk = !failure && (prompt.expect === 'ui' ? score.calledUi : !score.calledUi);
    score.rightTool = score.decisionOk && (prompt.expect === 'text' || (score.tool !== null && expectedTool(prompt, setup, score.tool)));
    return { promptId: prompt.id, format: setup.id, model, turns, score, errors, failure };
}

/** A `Complete` that plays back the recorded turns of one run, in order. */
export function replayComplete(turns: Turn[]): Complete {
    let i = 0;
    return async () => {
        const t = turns[i++];
        if (!t) throw new Error('the recording has no further turn');
        return { text: t.text, toolCalls: t.toolCalls, tokensIn: t.tokensIn, tokensOut: t.tokensOut, latencyMs: t.latencyMs };
    };
}

// ── The report ──────────────────────────────────────────────────────────────

export interface Row {
    model: string; format: string; runs: number;
    decisionPct: number; rightToolPct: number; validPct: number | null; firstTryPct: number | null;
    avgRepairs: number; avgTokens: number; avgLatencyMs: number; failures: number;
}

const pct = (n: number, d: number): number | null => (d === 0 ? null : Math.round((n / d) * 1000) / 10);
const avg = (xs: number[]): number => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

export function summarize(runs: RunRecord[]): Row[] {
    const groups = new Map<string, RunRecord[]>();
    for (const r of runs) groups.set(`${r.model}\u0000${r.format}`, [...(groups.get(`${r.model}\u0000${r.format}`) ?? []), r]);
    return [...groups.values()].map((g) => {
        const called = g.filter((r) => r.score.calledUi);
        return {
            model: g[0]!.model, format: g[0]!.format, runs: g.length,
            decisionPct: pct(g.filter((r) => r.score.decisionOk).length, g.length) ?? 0,
            rightToolPct: pct(g.filter((r) => r.score.rightTool).length, g.length) ?? 0,
            validPct: pct(called.filter((r) => r.score.valid).length, called.length),
            firstTryPct: pct(called.filter((r) => r.score.firstTryValid).length, called.length),
            avgRepairs: called.length ? Math.round((called.reduce((n, r) => n + r.score.repairs, 0) / called.length) * 100) / 100 : 0,
            avgTokens: avg(g.map((r) => r.score.tokensIn + r.score.tokensOut)),
            avgLatencyMs: avg(g.map((r) => r.score.latencyMs)),
            failures: g.filter((r) => r.failure).length,
        };
    });
}

const fmt = (v: number | null): string => (v === null ? 'n/a' : `${v}%`);

export function markdownReport(runs: RunRecord[], notes: string[] = []): string {
    const rows = summarize(runs);
    const lines = [
        '# Generative UI eval',
        '',
        '| model | format | runs | decision ok | right tool | valid (after repairs) | valid first try | avg repairs | avg tokens | avg latency (ms) | failed runs |',
        '|---|---|---|---|---|---|---|---|---|---|---|',
        ...rows.map((r) => `| ${r.model} | ${r.format} | ${r.runs} | ${fmt(r.decisionPct)} | ${fmt(r.rightToolPct)} | ${fmt(r.validPct)} | ${fmt(r.firstTryPct)} | ${r.avgRepairs} | ${r.avgTokens} | ${r.avgLatencyMs} | ${r.failures} |`),
        '',
        'decision ok: showed an interface when it should, plain text when it should. right tool: decision ok and the tool is one of the expected ones. valid: share of runs that called a UI tool whose call passed validation, with up to two repair rounds.',
    ];
    const bad = runs.filter((r) => !r.score.rightTool || r.score.valid === false || r.failure);
    if (bad.length) {
        lines.push('', '## Runs to look at', '', '| model | format | prompt | tool | valid | repairs | note |', '|---|---|---|---|---|---|---|');
        for (const r of bad) {
            const note = (r.failure ?? r.errors[0] ?? (r.score.decisionOk ? 'wrong tool' : 'wrong decision')).replace(/\|/g, '/').slice(0, 140);
            lines.push(`| ${r.model} | ${r.format} | ${r.promptId} | ${r.score.tool ?? '-'} | ${r.score.valid === null ? '-' : r.score.valid} | ${r.score.repairs} | ${note} |`);
        }
    }
    if (notes.length) lines.push('', '## Notes', '', ...notes.map((n) => `- ${n}`));
    return `${lines.join('\n')}\n`;
}
