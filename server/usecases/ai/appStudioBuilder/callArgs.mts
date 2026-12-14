/**
 * Reading one tool call of a builder round before it runs, and the notes its result carries after:
 * the arguments (a step patch expanded to the whole list of steps before any gate reads the call,
 * appStudio/dataPack/stepPatch.mts), the answer when the call cannot run as sent, and the hints of
 * a recovered or repaired call.
 */

import { createRequire } from 'node:module';
import { expandRecipePatch } from '../../../appStudio/dataPack/stepPatch.mts';

const nodeRequire = createRequire(import.meta.url);
const { parseToolArgs, RECOVERED_CALL_HINT, REPAIRED_CALL_HINT } = nodeRequire('./turnLoop') as {
    parseToolArgs(raw: string, toolName: string): { args: unknown; truncated?: boolean };
    RECOVERED_CALL_HINT: string;
    REPAIRED_CALL_HINT: string;
};

export type CallRead = { args: unknown; early: Record<string, unknown> | null; truncated?: boolean };

/** The call's arguments, and the answer when it cannot run as sent (cut-off JSON, a patch that does not apply). */
export function readCallArgs(name: string, raw: string, draftWrap: { dataModel?: unknown }): CallRead {
    const parsed = parseToolArgs(raw, name);
    if (parsed.truncated) {
        return { args: parsed.args, truncated: true, early: { error: `Your arguments for ${name} were not valid JSON (likely truncated mid-call). Resend just THIS single tool call with complete, valid JSON arguments.` } };
    }
    const expanded = expandRecipePatch(name, parsed.args, draftWrap);
    if ('refusal' in expanded) return { args: parsed.args, early: expanded.refusal };
    return { args: expanded.args, early: null };
}

const withHint = (result: { _hints?: unknown }, hint: string): void => {
    result._hints = [...(Array.isArray(result._hints) ? result._hints : []), hint];
};

/**
 * The hints a recovered (written, not made) or repaired (cut-off) call carries in its result.
 * Recovered: the model never made this call, it wrote it, so the result says so where it reads
 * (an error result keeps its own hint). Repaired: the adapter closed a cut-off argument string
 * after its last complete entry (base.js); without the hint the model assumes the tail landed too.
 */
export function addCallHints(tc: { _recovered?: unknown; _repaired?: unknown }, toolResult: unknown): void {
    if (!toolResult || typeof toolResult !== 'object') return;
    const result = toolResult as { _hints?: unknown };
    if (tc._recovered) withHint(result, RECOVERED_CALL_HINT);
    if (tc._repaired) withHint(result, REPAIRED_CALL_HINT);
}
