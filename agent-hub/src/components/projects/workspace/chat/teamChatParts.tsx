// Small parts of the team chat view: the project items a chat mentions (its
// source bar), and the line above the messages that says who reads along and
// how to ask Bee.

import type { TeamChat, TeamChatMessage, TeamChatRef } from '@/api/queries/projectChats';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { effectiveMode } from './BeeAnswersDialog';
import type { ChatSourceRef } from './TeamChatComposer';

/** Every project item this chat's messages mention, once, by the name the members know it under: the source bar. */
export function sourcesOf(messages: TeamChatMessage[], refTitle: (ref: TeamChatRef) => string): ChatSourceRef[] {
    const seen = new Set<string>();
    const out: ChatSourceRef[] = [];
    for (const message of messages) {
        if (message.deleted) continue;
        for (const ref of message.refs || []) {
            const id = `${ref.kind}:${ref.id}`;
            const name = refTitle(ref);
            if (seen.has(id) || !name) continue;
            seen.add(id);
            out.push({ ref, name });
        }
    }
    return out;
}

function beeLine(t: TranslateFn, mode: TeamChat['aiMode'], asksBee: boolean): string {
    if (asksBee) return t('project_flow.alone.bee_answers', 'Bee answers every message.');
    return mode === 'off'
        ? t('project_work.chats.intro_bee_off', 'Bee does not answer here.')
        : t('project_work.chats.intro_ask_bee', 'Type @Bee to ask Bee.');
}

/** Who reads along, and how to ask Bee, said once above the messages. */
export function Intro({ chat, projectName, alone, asksBee }: {
    chat: TeamChat; projectName: string;
    /** Nobody but the reader is in the project. */
    alone: boolean;
    /** Every message goes to Bee. */
    asksBee: boolean;
}) {
    const { t } = useTranslation();
    return (
        <p className="m-0 flex-shrink-0 px-4 pt-3 text-center text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" data-testid="team-chat-intro">
            {alone
                ? t('project_flow.alone.only_you', 'Only you are in this project.')
                : t('project_work.chats.intro_everyone', 'Everyone in {project} can read this chat.', { project: projectName })}{' '}
            {beeLine(t, effectiveMode(chat), asksBee)}
        </p>
    );
}
