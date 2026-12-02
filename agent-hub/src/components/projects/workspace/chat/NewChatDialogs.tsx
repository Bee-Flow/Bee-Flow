// The other two entries of "New chat" in a project (the first, "With the
// team", simply opens a new team chat): a private chat with Bee, which starts
// with what you ask, and moving one of your own chats into the project.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { directConversationsOptions } from '@/api/queries/hubData';
import { projectKeys, type Project } from '@/api/queries/projects';
import { apiRequest } from '@/api/typedRequest';
import { toast } from '@/components/shared/Toast';
import useRelativeTime from '@/hooks/useRelativeTime';
import { useTranslation } from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { displayChatTitle } from '@/utils/chatTitle';
import type { StartChat } from '../types';

const FIELD = 'block w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 py-2 text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)]';

/** "Just me and Bee": the chat starts with the first question, in the main chat screen, with the project as its context. */
export function PrivateChatDialog({ project, onStartChat, onClose }: { project: Project; onStartChat: StartChat; onClose: () => void }) {
    const { t } = useTranslation();
    const id = useId();
    const [message, setMessage] = useState('');
    const start = () => { if (onStartChat({ project, message, share: false })) onClose(); };
    return (
        <Dialog open onClose={onClose} title={t('project_work.chats.new_private', 'Just me and Bee')}
            description={t('project_work.chats.new_private_reopen', 'Only you can see this chat. Reopen it under Chats → Private in {project}.', { project: project.name })}
            primary={{ label: t('project_chat.start_chat', 'Start chat'), onClick: start, disabled: !message.trim() }}>
            <label htmlFor={id} className="sr-only">{t('project_work.chats.new_private_label', 'What do you want to ask Bee?')}</label>
            <textarea id={id} rows={3} value={message} onChange={event => setMessage(event.target.value)} data-testid="new-private-chat-message"
                placeholder={t('project_work.chats.new_private_label', 'What do you want to ask Bee?')} className={cx(FIELD, FOCUS_RING, TEXT_MD, 'resize-y')} />
        </Dialog>
    );
}

/** "Move an existing chat here": one of my private chats with Bee that is in no project yet. It moves; it is not copied. */
export function MoveChatHereDialog({ project, onClose }: { project: Project; onClose: () => void }) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const ago = useRelativeTime();
    const chats = useQuery(directConversationsOptions());
    const [filter, setFilter] = useState('');
    const [picked, setPicked] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const needle = filter.trim().toLocaleLowerCase();
    const mine = (chats.data || []).filter(chat => !chat.project_id && !chat.agent_id && (!needle || displayChatTitle(chat.title, t).toLocaleLowerCase().includes(needle)));
    const move = async () => {
        if (!picked) return;
        setBusy(true);
        try {
            await apiRequest('PUT /api/projects/{id}/conversations', { params: { id: project.id }, body: { assign: [{ id: picked, type: 'direct' }] } });
            await Promise.all([
                qc.invalidateQueries({ queryKey: projectKeys.myChats(project.id) }),
                qc.invalidateQueries({ queryKey: directConversationsOptions().queryKey }),
            ]);
            toast.success(t('project_work.chats.moved', 'The chat now lives in {project}, private with Bee.', { project: project.name }));
            onClose();
        } catch {
            toast.error(t('sidebar.project_move_failed', 'Could not move this chat. It is still where it was.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog open onClose={onClose} title={t('project_work.chats.move_here', 'Move an existing chat here')}
            description={t('project_work.chats.move_here_desc', 'It moves to {project} and stays private with Bee: only you see it, and Bee now uses what the project knows. You can make it a team chat afterwards.', { project: project.name })}
            primary={{ label: t('project_work.chats.move_here_confirm', 'Move here'), onClick: () => void move(), busy, disabled: !picked }}>
            <input type="search" value={filter} onChange={event => setFilter(event.target.value)} aria-label={t('find.filter.chats', 'Filter chats')}
                placeholder={t('project_work.chats.filter_placeholder', 'Filter chats…')} className={cx(FIELD, FOCUS_RING, TEXT_SM, 'mb-2 h-9 py-0')} />
            {chats.isPending && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_chat.loading', 'Loading chats…')}</p>}
            {chats.isError && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{t('project_work.chats.move_load_failed', 'Your chats could not be loaded.')}</p>}
            {chats.data && mine.length === 0 && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_work.chats.move_none', 'No private chats to move.')}</p>}
            {mine.length > 0 && (
                <fieldset className="m-0 flex max-h-64 flex-col overflow-y-auto border-0 p-0" data-testid="move-chat-choices">
                    <legend className="sr-only">{t('project_work.chats.move_legend', 'Your private chats')}</legend>
                    {mine.slice(0, 100).map(chat => (
                        <label key={chat.id} className={cx('flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-subtle)]', TEXT_SM)}>
                            <input type="radio" name="move-chat" checked={picked === chat.id} onChange={() => setPicked(chat.id)} className={cx('accent-[var(--ui-primary)]', FOCUS_RING)} />
                            <span className="min-w-0 flex-1 truncate">{displayChatTitle(chat.title, t)}</span>
                            {chat.updated_at && <span className="shrink-0 text-[var(--ui-text-muted)]">{ago(chat.updated_at)}</span>}
                        </label>
                    ))}
                </fieldset>
            )}
        </Dialog>
    );
}
