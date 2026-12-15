/**
 * A rate refusal from Studio before the executor is safe to repeat, including
 * for writes. A 429 from a connector, a lost response and a hard daily limit
 * must never be treated as such. Wait to the advertised time, within both the
 * step deadline and a shared two-minute allowance for this foreground click.
 */
import type { RunnerContext } from './runnerContext';
import type { SeqState } from './serverSteps';
import { readJson } from './core';

const CLICK_WAIT_MS = 120_000;
const MAX_ATTEMPTS = 4;
type Reply = { res: Response; payload: Record<string, unknown> | null };

function retryDelay({ res, payload }: Reply, now: number): number | null {
    if (res.status !== 429 || payload?.code !== 'rate_limited' || payload.beforeExecution !== true ||
        payload.retryable !== true || payload.daily !== false) return null;
    const raw = res.headers?.get?.('Retry-After');
    if (!raw) return null;
    const seconds = Number(raw);
    const wait = Number.isFinite(seconds) ? Math.ceil(seconds * 1000) : Date.parse(raw) - now;
    return Number.isFinite(wait) && wait > 0 ? wait : null;
}

type Step = { st: SeqState; stepIndex?: number; deadlineMs: number; post: (ms: number) => Promise<Response> };

async function waitForStep(ctx: RunnerContext, { st, stepIndex }: Step, waitMs: number): Promise<void> {
    const running = { status: 'running', error: null, result: undefined } as const;
    ctx.setEntry(st.actionId, { ...running, progress: {
        stepIndex: stepIndex ?? null, kind: null, message: null, executed: st.run?.serverSteps ?? 0,
        waiting: 'budget', retryAt: Date.now() + waitMs, loop: null,
    } });
    await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
    if (ctx.alive.current) ctx.setEntry(st.actionId, running);
}

export async function postWhenAdmitted(ctx: RunnerContext, step: Step): Promise<Reply> {
    const until = Date.now() + step.deadlineMs;
    const { run } = step.st;
    let waited = run?.budgetWaitMs ?? 0;
    for (let attempt = 1; ; attempt += 1) {
        const res = await step.post(Math.max(1, until - Date.now()));
        const reply = { res, payload: await readJson(res) };
        const delay = retryDelay(reply, Date.now());
        if (!delay || attempt >= MAX_ATTEMPTS || waited + delay > CLICK_WAIT_MS ||
            Date.now() + delay >= until || !ctx.alive.current) return reply;
        waited += delay;
        if (run) run.budgetWaitMs = waited;
        await waitForStep(ctx, step, delay);
        if (!ctx.alive.current || Date.now() >= until) return reply;
        if (run) run.handled = true;
    }
}
