// Small parts of the team chat view: the project items a chat mentions (its
// source bar), and the line above the messages that says who reads along and
// how to ask Bee.

import type { TeamChat, TeamChatMessage, TeamChatRef } from '@/api/queries/projectChats';
import { useTranslation } from '@/hooks/useTranslation';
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

/** Who reads along, and how to ask Bee, said once above the messages. */
export function Intro({ chat, projectName }: { chat: TeamChat; projectName: string }) {
    const { t } = useTranslation();
    const mode = effectiveMode(chat);
    return (
        <p className="m-0 flex-shrink-0 px-4 pt-3 text-center text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" data-testid="team-chat-intro">
            {t('project_work.chats.intro_everyone', 'Everyone in {project} can read this chat.', { project: projectName })}{' '}
            {mode === 'off'
                ? t('project_work.chats.intro_bee_off', 'Bee does not answer here.')
                : t('project_work.chats.intro_ask_bee', 'Type @Bee to ask Bee.')}
        </p>
    );
}
