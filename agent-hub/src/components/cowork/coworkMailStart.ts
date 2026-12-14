/**
 * "When a client mail arrives, summarise it": a brief the composer read as a start on each new e-mail
 * (server core/cowork/coworkCompose.js `startsOn: 'new_mail'`). It becomes a task that starts on a new mail when that
 * can work: a mail app (Outlook or Gmail) is connected, and something answers the mail, an agent the brief named or
 * fixed steps the organisation has. Otherwise the gap says why, and the owner picks a time instead.
 */
import type { CoworkSpec, CoworkTriggerPayload, MailProvider } from '@/api/cowork.types';
import { defaultMailTrigger } from './mailTrigger';

export type MailStartGap = NonNullable<CoworkSpec['mailStartGap']>;

interface MailStartInput {
    spec: CoworkSpec | null;
    /** The mail apps the owner connected (GET /api/cowork/mail-providers). */
    providers: readonly string[];
    title: string;
    prompt: string;
    agentId: string;
    /** The organisation has fixed steps (automations). */
    steps: boolean;
    modelTier: string;
    enabledApps: string[] | null;
}

/** The mail start for this brief, why it cannot be offered, or null when the brief is not about new mail. */
export function mailStartOf(input: MailStartInput): { payload: CoworkTriggerPayload } | { gap: MailStartGap } | null {
    if (input.spec?.startsOn !== 'new_mail') return null;
    // A provisional payload only. The review requires a choice if both mail apps are connected.
    const provider: MailProvider | null = input.providers.includes('msgraph') ? 'msgraph' : input.providers.includes('gmail') ? 'gmail' : null;
    if (!provider) return { gap: 'no_mail_app' };
    if (!input.agentId && !input.steps) return { gap: 'no_runner' };
    return {
        payload: {
            title: input.title,
            prompt: input.prompt,
            repeatInterval: null,
            modelTier: input.agentId ? 'auto' : input.modelTier,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
            ...(input.agentId ? { agentId: input.agentId } : { setup: { steps: true } }),
            triggerKind: 'app_event',
            trigger: defaultMailTrigger(provider),
            ...(Array.isArray(input.enabledApps) ? { enabledApps: input.enabledApps } : {}),
        },
    };
}
