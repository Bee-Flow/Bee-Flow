/** Current browser state for the next provider request. Never add stale
 * limits, missing checks or image bytes to the persisted conversation. */
import { frameAppData } from '../../../appStudio/builderPrompt/appDataFrame.mts';
import { visualDraft } from '../../../appStudio/code/visualDraft.mts';
import { previewsLeft } from '../../../appStudio/builderTools/previewBudget.mts';
import { MAX_RENDERS_PER_TURN } from '../../../appStudio/screenRenderer.mts';
import { nameOfTool } from './toolGuide.mts';
import { deferDryRun, screenFeedback } from './team/screenProgress.mts';
import type { BuildCtx } from './buildRound.js';

type Context = Pick<BuildCtx, 'draftWrap' | 'messages' | 'tools' | 'iterationBudget' | 'screenWork'>;

function withFeedback(messages: Context['messages'], lines: string[]) {
    const last = messages.at(-1);
    // Keep an existing validation or repair note in the final position. A
    // separate user message here can obscure the actual reason for a retry.
    if (last?.role === 'user' && typeof last.content === 'string') {
        return [...messages.slice(0, -1), { ...last, content: [last.content, ...lines].join('\n') }];
    }
    return [...messages, { role: 'user' as const, content: lines.join('\n') }];
}

function hasRepairNote(messages: Context['messages']) {
    const last = messages.at(-1);
    return last?.role === 'user' && typeof last.content === 'string'
        && last.content.includes('[STUDIO INTERACTION]');
}

/** Remaining slots are shared with automatic tests. Keep all authorisation
 * and dispatch checks on the full menu, even when a tool is no longer useful. */
export function previewRequest(ctx: Context, iter: number) {
    const lines = screenFeedback(ctx.screenWork, ctx.draftWrap.def);
    if (!lines.length) return browserFeedback(ctx, iter);
    const messages = withFeedback(ctx.messages, lines);
    const tools = ctx.tools.filter(tool => !deferDryRun(ctx.screenWork, nameOfTool(tool)));
    return browserFeedback({ ...ctx, messages, tools }, iter);
}

function browserFeedback(ctx: Context, iter: number) {
    const { draftWrap, messages, tools } = ctx;
    const draft = visualDraft(draftWrap);
    const left = previewsLeft(draftWrap);
    const pending = draft?.probes.size ?? 0;
    if (!pending && left === MAX_RENDERS_PER_TURN) return { messages, tools };
    const lines = [`[STUDIO PREVIEWS] ${left} of ${MAX_RENDERS_PER_TURN} browser previews left, shared with automatic component checks.`];
    if (!left) lines.push('Stop requesting images or component previews. Only report verified work.');
    if (pending && draft && !hasRepairNote(messages)) {
        const first = draft.probes.values().next().value;
        lines.push('[STUDIO INTERACTION] Saving is blocked. Fix this first. Repeat the same path through the failed step on the same component, placement and viewport. Use the actual control names. Keep the requested behavior and all saved tests. A different action or screenshot cannot verify it.',
            frameAppData('app_code_render', first?.detail ?? ''));
    }
    const rounds = ctx.iterationBudget - iter;
    if (rounds <= 3) lines.push(`${rounds} model rounds left including this one. Finish the required checks and finalize. Skip optional changes.`);
    const menu = left && !pending ? tools : tools.filter(tool => {
        const name = nameOfTool(tool);
        return name !== 'app_screenshot' && (left > 0 || name !== 'app_code_render');
    });
    return { messages: withFeedback(messages, lines), tools: menu };
}

/** Once no matching rerun can be made the normal save gate reports the
 * unresolved step. Do not spend further model rounds on impossible repairs. */
export function exhaustedCheck(wrap: Context['draftWrap']) {
    return !previewsLeft(wrap) && !!visualDraft(wrap)?.probes.size;
}
