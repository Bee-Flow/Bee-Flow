#!/usr/bin/env node
/**
 * Run the AI table lookup golden set (appStudio/lookupGolden/) against a real model:
 * about 30 questions about a generated bike shop price list, each answered through the
 * App Studio AI step's lookup_table tool and checked against the answer worked out in
 * plain code. Prints one line per question and a score.
 *
 *   node scripts/lookup-golden.mts --budget 150000
 *   ... --model claude-haiku-5-5      the model (default: Claude Haiku 5.5)
 *   ... --only code-price,count-all   only these question ids
 *   ... --key-file <path>             read the API key from a file (else the SDK's own sign-in)
 *   ... --list                        print the questions and their expected answers; no model call
 *
 * --budget (tokens, input plus output) is REQUIRED for a model run and is a hard ceiling:
 * a call that might not fit is not made (runGolden.mts). Thinking is off, every answer is
 * capped at 600 tokens and a question gets at most four tool rounds.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type Anthropic from '@anthropic-ai/sdk';
import type { GoldenModel, QuestionResult, Turn } from '../appStudio/lookupGolden/runGolden.mts';

const nodeRequire = createRequire(import.meta.url);
const DEFAULT_MODEL = 'claude-haiku-5-5';

function argOf(args: string[], name: string): string | undefined {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
}

function fail(message: string): never {
    process.stderr.write(`${message}\n`);
    process.exit(2);
}

/** The run's turns as Messages API messages. */
function messagesOf(turns: Turn[]): Anthropic.MessageParam[] {
    return turns.map((t): Anthropic.MessageParam => {
        if (t.role === 'user') return { role: 'user', content: t.text };
        if (t.role === 'tool') return { role: 'user', content: t.results.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.content })) };
        const content: Anthropic.ContentBlockParam[] = [];
        if (t.text) content.push({ type: 'text', text: t.text });
        for (const c of t.toolCalls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.input });
        return { role: 'assistant', content };
    });
}

function anthropicModel(name: string, keyFile: string | undefined): GoldenModel {
    const Client = nodeRequire('@anthropic-ai/sdk') as typeof Anthropic & { default?: typeof Anthropic };
    const Ctor = Client.default || Client;
    const client = keyFile ? new Ctor({ apiKey: readFileSync(keyFile, 'utf8').trim() }) : new Ctor();
    return async ({ system, turns, tools, maxOutput }) => {
        const res = await client.messages.create({
            model: name,
            max_tokens: maxOutput,
            thinking: { type: 'disabled' },
            system,
            messages: messagesOf(turns),
            ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as Anthropic.Tool.InputSchema })) } : {}),
        });
        const u = res.usage;
        const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
        return {
            text: text || null,
            toolCalls: res.content.flatMap((b) => (b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: (b.input || {}) as Record<string, unknown> }] : [])),
            usage: { input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), output: u.output_tokens || 0 },
        };
    };
}

function listQuestions(): void {
    const { bikeShopRows } = nodeRequire('../appStudio/lookupGolden/bikeShop.mts') as typeof import('../appStudio/lookupGolden/bikeShop.mts');
    const { goldenQuestions } = nodeRequire('../appStudio/lookupGolden/questions.mts') as typeof import('../appStudio/lookupGolden/questions.mts');
    for (const q of goldenQuestions(bikeShopRows())) process.stdout.write(`${q.id}\t${q.kind}\t${q.question}\t${JSON.stringify(q.expect)}\n`);
}

function printResult(r: QuestionResult): void {
    const said = (r.answer || r.error || '').replace(/\s+/g, ' ').slice(0, 160);
    process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id.padEnd(22)} ${String(r.tokens).padStart(6)} tok  ${r.calls} call(s)  ${said}${r.ok ? '' : `  (want ${JSON.stringify(r.expect)})`}\n`);
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.includes('--list')) return listQuestions();
    const raw = argOf(args, '--budget');
    const budget = raw === undefined ? Number.NaN : Number(raw);
    if (!Number.isInteger(budget) || budget <= 0) fail('Refusing to run: give a hard token budget, e.g. --budget 150000 (input plus output tokens over the whole run).');
    const only = (argOf(args, '--only') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const model = argOf(args, '--model') || DEFAULT_MODEL;
    const { runGolden } = nodeRequire('../appStudio/lookupGolden/runGolden.mts') as typeof import('../appStudio/lookupGolden/runGolden.mts');
    const report = await runGolden({ model: anthropicModel(model, argOf(args, '--key-file')), budget, only, onResult: printResult });
    process.stdout.write(`\n${model}: ${report.passed}/${report.total} passed, ${report.spent} of ${report.budget} tokens${report.stopped ? `; stopped: ${report.stopped}` : ''}\n`);
    process.exitCode = report.passed === report.total ? 0 : 1;
}

main().catch((e: unknown) => fail(e instanceof Error && e.stack ? e.stack : String(e)));
