/**
 * Outside text in an unattended Cowork run that follows no plan (a prompt run or an agent run): once the run has
 * read text written outside the workspace, it sends nothing more, to nobody, its owner included.
 *
 * A plan is judged on its structure before it runs (./plan/outsideText.mts, decision 0031). A prompt or agent run
 * has no plan to judge: the model picks its tools as it goes. So the same rule is held at run time, per call:
 *
 *   - a call that reads outside text (a mailbox or a group conversation, a read on the open web) marks the run;
 *   - from then on a call that SENDS (the side-effect map's `sends`: a mail, a chat message, a share) is refused
 *     before it runs, with a sentence the model reads: save it as a draft, or hand it to the owner the way this kind
 *     of run can (a prompt run in its final answer, an agent run with a review request);
 *   - and so is a call to the open web (a page, a search, an HTTP request, a public link): its address or query is
 *     picked by the run, so it can carry what the run read to whoever wrote the outside text;
 *   - and so is a tool nobody classified (an MCP server's, a custom integration's, a name the side-effect map does
 *     not know): what it does is unknown, so it counts as sending. The tools that only touch the run itself stay.
 *
 * Writing inside the owner's own apps (a draft, a row, a file) stays possible: the owner looks at it. A run started by
 * a new mail has its own, stricter allow-list (core/agentRuntime/toolPolicy/mailRun.mts) and is not held here.
 *
 * The mark is set when the reading call is let through, before it runs, so a send in the same batch is held too.
 */

import { createRequire } from 'node:module';
import { OUTSIDE_TEXT_APPS } from './plan/outsideText.mts';

const nodeRequire = createRequire(import.meta.url);

type Effect = 'reads' | 'writes' | 'sends';

export interface GuardLookups {
    appOf: (toolName: string) => string | null;
    effectOf: (toolName: string) => Effect;
    isOpenWebRead: (toolName: string) => boolean;
    /** Does the side-effect map know this tool (reads, writes inside the owner's apps, or sends)? */
    isClassified?: (toolName: string) => boolean;
}

export function defaultLookups(): GuardLookups {
    const map = nodeRequire('../automationModel/sideEffectMap.js') as { effectOf: (n: string) => Effect; READ_ONLY: ReadonlySet<string>; SENDS: ReadonlySet<string>; SIDE_EFFECTS: ReadonlySet<string> };
    const { OUTSIDE_READS, RUN_LOCAL_TOOLS } = nodeRequire('../agentRuntime/toolPolicy/mailRun.mts') as { OUTSIDE_READS: ReadonlySet<string>; RUN_LOCAL_TOOLS: ReadonlySet<string> };
    const { appIdForTool } = nodeRequire('../agentRuntime/toolPolicy/appIndex.js') as { appIdForTool: (n: string) => string | null };
    return {
        appOf: (n) => appIdForTool(n),
        effectOf: (n) => map.effectOf(n),
        isOpenWebRead: (n) => OUTSIDE_READS.has(n),
        isClassified: (n) => RUN_LOCAL_TOOLS.has(n) || map.READ_ONLY.has(n) || map.SENDS.has(n) || map.SIDE_EFFECTS.has(n),
    };
}

/** Does this tool read text an outside party wrote? */
export function readsOutsideText(toolName: string, lookups: GuardLookups): boolean {
    if (lookups.isOpenWebRead(toolName)) return true;
    let app: string | null = null;
    try { app = lookups.appOf(toolName); } catch { app = null; }
    return app !== null && OUTSIDE_TEXT_APPS.has(app) && lookups.effectOf(toolName) === 'reads';
}

const HELD = 'This run has read text written outside the workspace (a mail or a web page), so from now on it sends nothing at all, also not to the owner, goes to nothing on the open web and uses no tool whose effect is unknown. Do not try another tool to send it.';

/** What a prompt run reads when a call is held: it has no review tool, and its final answer reaches the owner. */
export const OUTSIDE_TEXT_REFUSAL = `${HELD} Save what you wanted to send as a draft for the owner, or put it in your final answer: the owner reads that.`;

/** What an agent run reads when a call is held: it can ask its owner with cowork_request_review. */
export const OUTSIDE_TEXT_REFUSAL_AGENT = `${HELD} Save what you wanted to send as a draft for the owner, or call cowork_request_review when the owner has to decide.`;

/** What a run keeps: whether it read outside text. */
export interface OutsideTextMark { seen: boolean }

export function createOutsideTextMark(): OutsideTextMark {
    return { seen: false };
}

/**
 * One call, before it runs: marks the run when the call reads outside text, and answers the refusal when the run is
 * marked and the call sends. Null: the call may run. `refusal` is the sentence for this kind of run (a prompt run's
 * by default).
 */
export function holdCall(mark: OutsideTextMark, toolName: string, lookups: GuardLookups = defaultLookups(), refusal: string = OUTSIDE_TEXT_REFUSAL): string | null {
    if (mark.seen && (lookups.isOpenWebRead(toolName) || !(lookups.isClassified?.(toolName) ?? true))) return refusal;
    if (readsOutsideText(toolName, lookups)) {
        mark.seen = true;
        return null;
    }
    return mark.seen && lookups.effectOf(toolName) === 'sends' ? refusal : null;
}
