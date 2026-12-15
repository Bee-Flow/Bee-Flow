/**
 * A refused /step did not get as far as the executor. Give the browser a
 * positive indication of that fact: it can retry even a create only in this
 * case. A provider 429 or an ambiguous network failure is a different case.
 */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';
import { limitersForStepDef } from '../stepBudget.mts';
import type { StepBudget, Limiter } from '../stepBudget.mts';
import { currentStepTrace, pushTraceEvent } from './runTrace.mts';
import { loggedSignedInStep } from './clickRuns.mts';

const nodeRequire = createRequire(import.meta.url);
const { stepLimiter, actionRunKey } = nodeRequire('../rateLimits') as {
    stepLimiter: Limiter; actionRunKey: (req: Request) => string;
};
const { perUserRateLimit } = nodeRequire('../../utils/perUserRateLimit') as typeof import('../../utils/perUserRateLimit.js');
const log = nodeRequire('../../telemetry/log') as { warn: (s: string) => void };

type Refusal = { limiter: string; retryAfterSecs: number; daily: boolean; correlationId: string };
type Click = Parameters<typeof loggedSignedInStep>[0];
const deferred = new WeakMap<Request, Refusal>();
// Keep the ingress guard ahead of the parser. Only a bounded number of
// refusals may reach the role checks to attach the error to the right run.
// Even for those requests no step can run or spend a secondary budget.
const auditBudget = perUserRateLimit({ name: 'studio-step-refusal-audit', windowMs: 60_000, max: 5 });
const ingress = { name: 'STUDIO_APP_STEP_RATE', daily: false, limiter: stepLimiter };
// The last step may have used the last /step token. Reporting the outcome
// executes nothing and must not cost a step or suppress the next click.
export const endReportLimiter = perUserRateLimit({
    name: 'studio-run-end', windowMs: 60_000, max: 60, keyFn: (req) => actionRunKey(req as Request),
});

async function charge(req: Request, budget: StepBudget): Promise<Refusal | null> {
    const got = await budget.limiter.take(actionRunKey(req));
    if (got.ok) return null;
    return {
        limiter: budget.name, retryAfterSecs: got.retryAfterSecs, daily: budget.daily,
        correlationId: req.id || randomUUID(),
    };
}

function refusal(r: Refusal) {
    return {
        code: 'rate_limited', beforeExecution: true, retryable: !r.daily,
        error: r.daily ? 'The daily email limit has been reached. Try again tomorrow.'
            : `Too many requests. Retry in ${r.retryAfterSecs}s.`,
        ...r,
    };
}

function send(res: Response, r: Refusal): void {
    res.set('Retry-After', String(r.retryAfterSecs));
    res.status(429).json(refusal(r));
}

async function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const blocked = await charge(req, ingress);
    if (!blocked) return next();
    if (!(await auditBudget.take(actionRunKey(req))).ok) return send(res, blocked);
    deferred.set(req, blocked);
    return next();
}
export const stepAdmission = Object.assign(rateLimitMiddleware, { limiterName: stepLimiter.limiterName });

async function refusalFor(req: Request, step: Click['step']): Promise<Refusal | null> {
    const denied = deferred.get(req);
    if (denied) return denied;
    for (const budget of limitersForStepDef(step)) {
        const blocked = await charge(req, budget);
        if (blocked) return blocked;
    }
    return null;
}

/** Called after the role gate. Only labels from the definition, counts and a correlation ID enter the log. */
export async function admitStep(req: Request, res: Response, click: Click): Promise<boolean> {
    const blocked = await refusalFor(req, click.step);
    if (!blocked) return true;
    const event = { type: 'budget', ...blocked };
    const iteration = Number.isInteger(click.body?.index) ? Number(click.body?.index) : null;
    log.warn(`[StudioStep] refused ${JSON.stringify({ ...event, stepIndex: Number(click.body?.stepIndex), iteration })}`);
    await loggedSignedInStep(click, async () => {
        const trace = currentStepTrace();
        if (trace) pushTraceEvent(trace, event);
        return { ok: false, ...refusal(blocked) };
    });
    send(res, blocked);
    return false;
}
