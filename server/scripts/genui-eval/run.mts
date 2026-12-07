#!/usr/bin/env node
/**
 * genui-eval: how well do models ask for an interface, in each of the four formats? See README.md.
 *
 *   cd server && node scripts/genui-eval/run.mts --dry-run
 *   cd server && ANTHROPIC_API_KEY=... node scripts/genui-eval/run.mts --models claude-haiku-5-5 --max-tokens 200000
 *   cd server && node scripts/genui-eval/run.mts --replay .genui-eval-out/run-<time>.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ALL_FORMATS, loadFormat, type FormatId, type FormatSetup } from './formats.mts';
import { findPrompt, promptsFor, type EvalPrompt } from './prompts.mts';
import { keyVars, makeComplete, resolveProvider } from './providers.mts';
import { BudgetStop, driveRun, markdownReport, newBudget, replayComplete, type RunRecord } from './score.mts';

export interface Options {
    models: string[]; formats: FormatId[]; promptIds: string[] | null;
    maxTokens: number; maxCalls: number; out: string; dryRun: boolean; replay: string | null;
    widgetsModule?: string; visualModule?: string;
}

const VALUE_FLAGS = new Set(['--models', '--formats', '--prompts', '--max-tokens', '--max-calls', '--out', '--replay', '--widgets-module', '--visual-module']);

export function parseArgs(argv: string[]): Options {
    const flags = new Map<string, string>();
    let dryRun = false;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i] as string;
        if (a === '--dry-run') dryRun = true;
        else if (VALUE_FLAGS.has(a)) {
            const v = argv[++i];
            if (v === undefined) throw new Error(`${a} needs a value`);
            flags.set(a, v);
        } else throw new Error(`Unknown argument ${a}`);
    }
    const list = (k: string): string[] | null => (flags.has(k) ? (flags.get(k) as string).split(',').map((s) => s.trim()).filter(Boolean) : null);
    const formats = (list('--formats') ?? ALL_FORMATS) as FormatId[];
    for (const f of formats) if (!ALL_FORMATS.includes(f)) throw new Error(`Unknown format "${f}" (one of ${ALL_FORMATS.join(', ')})`);
    return {
        models: list('--models') ?? ['claude-haiku-5-5'], formats, promptIds: list('--prompts'),
        maxTokens: Number(flags.get('--max-tokens') ?? 200_000), maxCalls: Number(flags.get('--max-calls') ?? 300),
        out: flags.get('--out') ?? '.genui-eval-out', dryRun, replay: flags.get('--replay') ?? null,
        widgetsModule: flags.get('--widgets-module'), visualModule: flags.get('--visual-module'),
    };
}

/** The prompts of one format: all of its own, or the named ones among them (`--prompts`). */
function selectPrompts(ids: string[] | null, format: string): EvalPrompt[] {
    const own = promptsFor(format);
    return ids ? own.filter((p) => ids.includes(p.id)) : own;
}

function checkPromptIds(ids: string[] | null): void {
    const missing = (ids ?? []).filter((id) => !findPrompt(id));
    if (missing.length) throw new Error(`Unknown prompt id(s): ${missing.join(', ')}`);
}

async function loadFormats(opts: Options): Promise<{ setups: FormatSetup[], notes: string[] }> {
    const setups: FormatSetup[] = [];
    const notes: string[] = [];
    for (const id of opts.formats) {
        const loaded = await loadFormat(id, opts);
        if ('setup' in loaded) setups.push(loaded.setup);
        else notes.push(`format "${id}" skipped: ${loaded.reason}`);
    }
    return { setups, notes };
}

/** Re-score recorded runs offline: the tool calls are executed again against the current validators. */
export async function replayFile(file: string, opts: Pick<Options, 'widgetsModule' | 'visualModule'> = {}): Promise<{ runs: RunRecord[], notes: string[] }> {
    const recorded = JSON.parse(readFileSync(file, 'utf8')) as { runs: RunRecord[] };
    const formats = [...new Set(recorded.runs.map((r) => r.format))] as FormatId[];
    const setups = new Map<string, FormatSetup>();
    const notes: string[] = [];
    for (const id of formats) {
        const loaded = await loadFormat(id, opts);
        if ('setup' in loaded) setups.set(id, loaded.setup);
        else notes.push(`format "${id}" skipped: ${loaded.reason}`);
    }
    const runs: RunRecord[] = [];
    for (const r of recorded.runs) {
        const setup = setups.get(r.format);
        const prompt = findPrompt(r.promptId);
        if (!setup || !prompt) { if (!prompt) notes.push(`prompt "${r.promptId}" is unknown, run skipped`); continue; }
        runs.push(await driveRun(prompt, setup, r.model, replayComplete(r.turns)));
    }
    return { runs, notes };
}

export async function main(argv: string[]): Promise<number> {
    const opts = parseArgs(argv);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const write = (runs: RunRecord[], notes: string[], tag: string): void => {
        mkdirSync(opts.out, { recursive: true });
        const base = path.join(opts.out, `${tag}-${stamp}`);
        writeFileSync(`${base}.json`, JSON.stringify({ createdAt: new Date().toISOString(), runs }, null, 2));
        writeFileSync(`${base}.md`, markdownReport(runs, notes));
        console.log(`Wrote ${base}.json and ${base}.md`);
    };

    if (opts.replay) {
        const { runs, notes } = await replayFile(opts.replay, opts);
        console.log(markdownReport(runs, notes));
        write(runs, notes, 'replay');
        return 0;
    }

    checkPromptIds(opts.promptIds);
    const { setups, notes } = await loadFormats(opts);
    const perFormat = setups.map((s) => selectPrompts(opts.promptIds, s.id).length);
    const total = opts.models.length * perFormat.reduce((a, b) => a + b, 0);
    const promptCount = new Set(perFormat).size === 1 ? `${perFormat[0] ?? 0}` : `${Math.min(...perFormat)} to ${Math.max(...perFormat)}`;
    console.log(`Plan: ${opts.models.length} model(s) x ${setups.length} format(s) x ${promptCount} prompt(s) = ${total} runs (up to ${total * 3} calls with repairs).`);
    for (const m of opts.models) {
        const p = resolveProvider(m);
        console.log(`  model ${m}: provider ${p.provider}, needs ${keyVars(p.provider).join(', ')}`);
    }
    for (const s of setups) console.log(`  format ${s.id}: tools ${[...s.uiTools].join(', ')}`);
    for (const n of notes) console.log(`  ${n}`);
    console.log(`  budget: ${opts.maxTokens} tokens, ${opts.maxCalls} calls`);
    if (opts.dryRun) return 0;
    if (setups.length === 0) { console.error('No format could be loaded.'); return 1; }

    const budget = newBudget(opts.maxTokens, opts.maxCalls);
    const runs: RunRecord[] = [];
    try {
        for (const model of opts.models) {
            const complete = makeComplete(model);
            for (const setup of setups) {
                for (const prompt of selectPrompts(opts.promptIds, setup.id)) {
                    const run = await driveRun(prompt, setup, model, complete, { budget });
                    runs.push(run);
                    console.log(`${model} ${setup.id} ${prompt.id}: tool=${run.score.tool ?? '-'} valid=${run.score.valid} repairs=${run.score.repairs}${run.failure ? ` FAILED ${run.failure}` : ''}`);
                }
            }
        }
    } catch (err) {
        if (!(err instanceof BudgetStop)) throw err;
        notes.push(`stopped at the budget after ${budget.calls} calls and ${budget.tokens} tokens; the last run was not recorded`);
    }
    console.log(markdownReport(runs, notes));
    write(runs, notes, 'run');
    return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
    main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err: Error) => { console.error(err.message); process.exitCode = 1; });
}
