/**
 * Mail drafts per label: one Cowork task per label (a brand, a department, a team mailbox), each with the agent that
 * holds that label's knowledge, tone, instructions and connections, a mailbox, which mails it takes, and what it adds
 * to every run. Pure rules here; ./MailDraftSetup.tsx draws them.
 *
 * Two labels must not mix: an agent that answers for label A and reads a knowledge base of label B can put B's facts
 * in A's mail. `labelOverlaps` finds the other mail tasks of this person that watch ANOTHER mailbox with an agent that
 * reads one of the same knowledge bases; the form asks for a confirmation before it saves one.
 */
import type { CoworkAgent, CoworkItem, CoworkTriggerPayload, MailTrigger } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { Microsoft365Status } from '@/api/queries/microsoft365';
import { isOwnMailbox } from '@/components/automation/Builder/flow/settings/outlookMailbox/outlookMailbox';
import { isMailTriggerItem, normaliseMailTrigger } from './mailTrigger';

/** The agent fields this model reads (/api/agents/all returns the whole config). */
export type SetupAgent = CoworkAgent & {
    config?: {
        knowledge_base_ids?: unknown;
        knowledgeBaseIds?: unknown;
        tools?: Record<string, { mailAccess?: unknown } | undefined> | null;
    } | null;
};

export interface MailDraftSetup {
    title: string;
    agentId: string;
    instructions: string;
    trigger: MailTrigger;
}

/** The instructions a new label starts with; the person adds the label's own (tone, signature, what never to say). */
function defaultInstructions(t: TranslateFn): string {
    return t('cowork_routines.mail.instructions', 'Save a draft reply in the same Outlook conversation. Use the sender’s language and a professional tone. Use only the conversation and approved sources. Flag what still needs checking. Never send anything.');
}

export function emptySetup(t: TranslateFn): MailDraftSetup {
    return { title: '', agentId: '', instructions: defaultInstructions(t), trigger: { provider: 'msgraph', event: 'mail.new', filter: { category: 'Bee' } } };
}

/** A setup from an existing mail task: the same agent, instructions and selection, for the next label. */
export function copyOf(item: Pick<CoworkItem, 'title' | 'agentId' | 'prompt' | 'trigger'>, t: TranslateFn): MailDraftSetup {
    return {
        title: t('cowork.mail_drafts.copy_title', '{title} (copy)', { title: item.title }),
        agentId: item.agentId || '',
        instructions: item.prompt || defaultInstructions(t),
        trigger: item.trigger || emptySetup(t).trigger,
    };
}

const idsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function knowledgeOf(agent: SetupAgent | undefined): string[] {
    if (!agent?.config) return [];
    return [...new Set([...idsOf(agent.config.knowledge_base_ids), ...idsOf(agent.config.knowledgeBaseIds)])];
}

/** This form promises human review. A mail agent with send_reply can send without it. */
export function isDraftAgent(agent: SetupAgent | undefined): boolean {
    return agent?.config?.tools?.outlook?.mailAccess === 'draft';
}

/** Each kind of mailbox has its own Microsoft grant. Never substitute the other mailbox's permission. */
export function hasDraftGrant(status: Microsoft365Status | undefined, mailbox?: string): boolean {
    if (!status?.connected) return false;
    return (isOwnMailbox(mailbox) ? status.draftGranted : status.sharedDraftGranted) === true;
}

const mailboxOf = (trigger: MailTrigger | null | undefined) => (trigger?.filter?.mailbox || 'me').trim().toLowerCase();

/** The other mail tasks that watch another mailbox with an agent sharing a knowledge base with this one. */
export function labelOverlaps(setup: MailDraftSetup, items: CoworkItem[], agents: SetupAgent[], exceptId?: string): CoworkItem[] {
    const mine = new Set(knowledgeOf(agents.find(a => a.id === setup.agentId)));
    if (mine.size === 0) return [];
    const mailbox = mailboxOf(setup.trigger);
    return items.filter(item => {
        if (item.id === exceptId || !isMailTriggerItem(item) || mailboxOf(item.trigger) === mailbox) return false;
        return knowledgeOf(agents.find(a => a.id === item.agentId)).some(id => mine.has(id));
    });
}

export function isSetupReady(setup: MailDraftSetup): boolean {
    const kind = setup.trigger.filter?.category !== undefined ? 'category' : setup.trigger.filter?.folder !== undefined ? 'folder' : 'all';
    const named = kind === 'all' || !!(setup.trigger.filter?.category || setup.trigger.filter?.folder || '').trim();
    return !!setup.title.trim() && !!setup.agentId && !!setup.instructions.trim() && named;
}

export function setupPayload(setup: MailDraftSetup, timezone: string): CoworkTriggerPayload {
    return {
        title: setup.title.trim(),
        prompt: setup.instructions.trim(),
        repeatInterval: null,
        modelTier: 'thinking',
        timezone,
        agentId: setup.agentId,
        triggerKind: 'app_event',
        trigger: normaliseMailTrigger(setup.trigger),
    };
}
