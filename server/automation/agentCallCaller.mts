/**
 * agentCallCaller.mts: an agent starts an automation that runs on the
 * connections of the person who asks (runPolicy.connections = 'caller').
 *
 * Two questions, answered before any run starts:
 *
 *   1. May this person start it? Who may use the agent may use the automations
 *      bound to it: the run only ever acts with the person's own connections.
 *      A share on the automation ('Can start' or more) counts as well.
 *   2. Has the person confirmed what it does with their connections (the
 *      one-time notice, core/automationRunner/callerNotice.js)? If not, nothing
 *      runs: the agent gets a `needs_confirmation` answer and the chat shows it
 *      as one card ("This uses your own Microsoft account. Go ahead?"). Its yes
 *      records the notice (POST /api/automation/:id/caller-notice/seen with the
 *      agent), and the next ask runs.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

interface AutomationLike {
    id: string;
    userId?: string;
    organizationId?: string | null;
    definition?: object;
}

interface NoticeStore {
    getCallerNoticeAck: (userId: string, automationId: string) => Promise<string[] | null>;
}

interface Notice { applies: boolean; seen: boolean; providers: string[]; destinations: string[]; items: string[] }

export interface CallerGateDeps {
    canStart: (automation: AutomationLike, userId: string) => Promise<boolean>;
    mayUseAgent: (userId: string, agentId: string) => Promise<boolean>;
}

export type CallerVerdict =
    | { ok: true }
    | { ok: false; reason: string; code: string; message: string };

/** The production notice lookup (the same one the run's own check uses). */
export function defaultDescribeNotice(): (args: { automation: AutomationLike; userId: string; store: NoticeStore }) => Promise<Notice> {
    return (args) => nodeRequire('../core/automationRunner/callerNoticeText.js').describeCallerNotice(args);
}

/** May `asker` start this caller-mode automation through `agentId`? */
export async function admitCaller(
    { automation, asker, agentId }: { automation: AutomationLike; asker: string | null; agentId: string | null },
    deps: CallerGateDeps,
): Promise<CallerVerdict> {
    if (!asker) {
        return { ok: false, reason: 'caller_missing', code: 'caller_required', message: 'This automation runs with the connections of the person who asks, and nobody is asking.' };
    }
    const allowed = await deps.canStart(automation, asker)
        || (agentId ? await deps.mayUseAgent(asker, agentId) : false);
    if (!allowed) {
        return { ok: false, reason: 'caller_no_access', code: 'automation_forbidden', message: 'You do not have access to run this automation.' };
    }
    return { ok: true };
}

export interface NeedsConfirmation {
    status: 'needs_confirmation';
    notice: { automationId: string; agentId: string | null; apps: string[]; destinations: string[]; items: string[] };
    tellUser: string;
}

/**
 * The confirmation the person still has to give, or null when they gave it for
 * everything the automation uses now (or it does not apply to them).
 */
export async function pendingConfirmation(
    { automation, asker, agentId, store }: { automation: AutomationLike; asker: string; agentId: string | null; store: NoticeStore },
    describe = defaultDescribeNotice(),
): Promise<NeedsConfirmation | null> {
    const notice = await describe({ automation, userId: asker, store });
    if (!notice.applies || notice.seen) return null;
    const apps = notice.providers.length ? notice.providers.join(', ') : 'your own';
    return {
        status: 'needs_confirmation',
        notice: { automationId: automation.id, agentId, apps: notice.providers, destinations: notice.destinations, items: notice.items },
        tellUser: `Nothing has run yet. Tell the person in one sentence that this uses their own ${apps} account and that they can confirm with the button in the chat, then ask again.`,
    };
}
