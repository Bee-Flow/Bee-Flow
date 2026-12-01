// A system message in a team chat: a notice with a code and no text, told in
// the reader's words. Somebody set the chat to Auto, so the AI may now join by
// itself — said once, in the conversation, with the way to one's own opt-out
// right next to it. Or the AI was asked and could not answer (an error, or
// privacy protection stopped it), so the question does not look ignored.

import { AlertTriangle, Sparkles } from 'lucide-react';
import type { TeamChatMessage } from '@/api/queries/projectChats';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';

/** The notice as one line, for the chat list's excerpt. */
export function noticeExcerpt(notice: string | null | undefined, t: TranslateFn): string {
    if (notice === 'ai_auto_on') return t('project_participation.list_notice_auto_on', 'Bee now joins by itself');
    if (notice === 'ai_failed') return t('project_chat_hints.notice_failed', 'Bee could not answer this message.');
    if (notice === 'ai_blocked') return t('project_chat_hints.notice_blocked', 'Privacy protection stopped Bee from answering this message.');
    return t('project_participation.notice_other', 'The chat settings changed');
}

const LINK = 'underline underline-offset-2 text-[var(--text-primary)] hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] rounded';

export default function SystemNotice({ message, nameOf, currentUserId, onShowAiSettings, onTryAgain }: {
    message: TeamChatMessage;
    nameOf: (userId: string | null | undefined) => string;
    currentUserId: string | null;
    onShowAiSettings?: () => void;
    /** Asks Bee the unanswered question again; absent when that is not this reader's, or not the last thing said. */
    onTryAgain?: () => void;
}) {
    const { t } = useTranslation();
    if (message.deleted) return null;
    const mine = !!currentUserId && message.authorUserId === currentUserId;
    const text = message.notice === 'ai_auto_on'
        ? (mine
            ? t('project_flow.alone.notice_auto_on', 'Bee joins this chat by itself. It answers when it can help, and says why.')
            : t('project_participation.notice_auto_on', '{name} let Bee join this chat by itself. It answers when it can help, and says why.', { name: nameOf(message.authorUserId) }))
        : noticeExcerpt(message.notice, t);
    const unanswered = message.notice === 'ai_failed' || message.notice === 'ai_blocked';
    const Icon = unanswered ? AlertTriangle : Sparkles;
    return (
        <li className="flex justify-center px-4 py-2" data-testid={`team-chat-notice-${message.id}`}>
            <div className={`max-w-xl flex items-start gap-2 px-3 py-2 rounded-full border text-[12px] text-[var(--text-secondary)] ${unanswered
                ? 'border-[color-mix(in_srgb,var(--warning)_30%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--warning)_8%,var(--bg-card))]'
                : 'border-[color-mix(in_srgb,var(--accent-primary)_25%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--accent-primary)_8%,var(--bg-card))]'}`}>
                <Icon className={`w-3.5 h-3.5 mt-0.5 flex-shrink-0 ${unanswered ? 'text-[var(--warning)]' : 'text-[var(--accent-primary)]'}`} aria-hidden="true" />
                <p className="m-0">
                    {text}
                    {onTryAgain && <> <button type="button" onClick={onTryAgain} className={LINK}>{t('project_flow.chats.ask_again', 'Try again')}</button></>}
                    {message.notice === 'ai_auto_on' && (
                        onShowAiSettings
                            ? <> <button type="button" onClick={onShowAiSettings}
                                className={LINK}>
                                {t('project_participation.notice_opt_out_link', 'Your AI settings')}
                            </button></>
                            : <> {t('project_participation.notice_opt_out_hint', 'You can keep it from joining after your own messages in Settings, Preferences.')}</>
                    )}
                </p>
            </div>
        </li>
    );
}
