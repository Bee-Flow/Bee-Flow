import type { BuilderStreamData } from '../builderStream';
import type { AppBuilderEventCtx } from './types';

// A save can settle several provisional steps at once. Apply only the
// server's explicit verdict for a matching tool at that position.
export function onProposalStatus(ctx: AppBuilderEventCtx, data: BuilderStreamData): void {
    const { edits, reason, clearReply } = data as { edits?: unknown; reason?: unknown; clearReply?: unknown };
    if (!Array.isArray(edits)) return;
    // Suggestions belong to the provisional screen. After rejection the
    // controls they refer to are gone, so there is nothing to fix in place.
    if (typeof reason === 'string' && reason) ctx.setLastValidation(null);
    ctx.patchAssistant(m => {
        // The assistant can start announcing success before a final check fails.
        // Leave the steps for review. The localized error follows in its own event.
        const reply = clearReply === true && typeof reason === 'string' && reason ? { ...m, content: '' } : m;
        if (!Array.isArray(m.toolCalls)) return reply;
        const toolCalls = [...m.toolCalls];
        for (const edit of edits) {
            if (!Number.isSafeInteger(edit?.index) || typeof edit.name !== 'string') continue;
            const call = toolCalls[edit.index];
            if (call?.name !== edit.name) continue;
            if (typeof reason === 'string' && reason) {
                toolCalls[edit.index] = { name: call.name, ok: false, discarded: true, errorSaid: true, error: reason };
            } else if (call.ok === false) toolCalls[edit.index] = { ...call, corrected: true };
        }
        return { ...reply, toolCalls };
    });
}
