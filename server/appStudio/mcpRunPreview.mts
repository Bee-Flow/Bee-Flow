/** Preview the values used by mail and row write steps without executing them. */
import { isObject, short, type Obj, type Step } from './mcpRunActionPolicy.mts';
import type { Run } from './mcpRunHost.mts';

const DATA_KINDS = ['record', 'records', 'aggregate'];

/**
 * What a send_email step WOULD address. Resolved with the executor's own resolver
 * (deps.resolveBinding), not resolveFor: the real step (actionExecutor/emailStep.js) does not
 * read record / records / aggregate bindings, so the preview must not either. Pure.
 */
export function wouldSendOf(run: Run, step: Step, ctx: Obj): Obj {
    const scope = run.deps.buildScope(ctx);
    const read = (b: unknown): unknown => {
        if (b === undefined || b === null) return null;
        try { return run.deps.resolveBinding(b, ctx, scope); } catch { return null; }
    };
    if (isObject(step.to) && DATA_KINDS.includes(String(step.to.kind)) && run.w.notes.size < 50) {
        run.w.notes.add(`${run.current}: send_email does not read a ${String(step.to.kind)} binding on \`to\`, so this step would have no recipient. Bind \`to\` to a field, formula or static value.`);
    }
    const to = read(step.to);
    return {
        to: Array.isArray(to) ? to.slice(0, 10).map((v) => short(v, 120)) : short(to, 200),
        subject: short(read(step.subject), 200),
        mode: step.mode === 'draft' ? 'draft' : 'send',
    };
}

/** The values and record id a record write WOULD use (only the parts the step sets). Pure. */
function wouldWriteOf(run: Run, step: Step, ctx: Obj): Obj {
    const scope = run.deps.buildScope(ctx);
    const read = (b: unknown): unknown => { try { return run.deps.resolveBinding(b, ctx, scope); } catch { return null; } };
    const out: Obj = {};
    if (isObject(step.values) && Object.keys(step.values).length) {
        const values: Obj = {};
        for (const [col, b] of Object.entries(step.values).slice(0, 200)) values[col] = read(b);
        out.values = values;
    }
    if (step.recordId !== undefined) out.recordId = read(step.recordId);
    return out;
}

/** wouldWrite of a record write; a filter-mode one also says how many rows it would change (read only). */
export async function wouldWriteFor(run: Run, step: Step, ctx: Obj): Promise<Obj> {
    const out = wouldWriteOf(run, step, ctx);
    if (step.filter === undefined || step.filter === null || !run.deps.previewWrite) return out;
    try {
        const preview = await run.deps.previewWrite(run.target.app, run.target.model, step, ctx);
        return { ...out, ...preview };
    } catch {
        return out;
    }
}
