/**
 * The short dialogs a chat's menu opens: Rename and Move to project. The open
 * chat's title menu (components/chat/ChatTitleHome) uses them; the sidebar's
 * rows have these inline in ConvRow.
 */
import { useEffect, useRef, useState } from 'react';
import type { Project } from '@/api/queries/projects';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import type { ChatRow } from './chatFilters';

const FIELD = cx('h-[var(--ui-height-control)] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]', TEXT_MD, FOCUS_RING);

export function RenameDialog({ chat, onClose, onRename }: { chat: ChatRow; onClose: () => void; onRename: (title: string) => unknown }) {
    const { t } = useTranslation();
    const [value, setValue] = useState(chat.title || '');
    const inputRef = useRef<HTMLInputElement>(null);
    // The dialog exists to type a new name: start there, with the old one selected.
    useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);
    const next = value.trim();
    const save = () => { if (next && next !== chat.title) void onRename(next); onClose(); };
    return (
        <Dialog
            open
            onClose={onClose}
            title={t('shell.chats.rename_title', 'Rename chat')}
            primary={{ label: t('shell.chats.rename_save', 'Save'), onClick: save, disabled: !next }}
        >
            <label className="sr-only" htmlFor="chat-rename">{t('shell.chats.rename_label', 'Name')}</label>
            <input
                id="chat-rename"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && next) save(); }}
                ref={inputRef}
                className={FIELD}
                data-testid="chat-rename-input"
            />
        </Dialog>
    );
}

export function MoveDialog({ chat, projects, onClose, onMove }: { chat: ChatRow; projects: readonly Project[]; onClose: () => void; onMove: (project: Project | null) => unknown }) {
    const { t } = useTranslation();
    const [target, setTarget] = useState<string>(chat.project_id || '');
    const changed = target !== (chat.project_id || '');
    const save = () => {
        if (changed) void onMove(target ? projects.find(p => p.id === target) ?? null : null);
        onClose();
    };
    return (
        <Dialog
            open
            onClose={onClose}
            title={t('shell.chats.move_title', 'Move to project')}
            description={t('shell.chats.move_hint', 'Filing a chat in a project keeps it private. Share it with the project\'s members from the same menu.')}
            primary={{ label: t('shell.chats.move_save', 'Move'), onClick: save, disabled: !changed }}
        >
            <fieldset className="m-0 flex max-h-[50vh] flex-col gap-1 overflow-y-auto border-0 p-0">
                <legend className="sr-only">{t('shell.chats.move_title', 'Move to project')}</legend>
                <label className="flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1 hover:bg-[var(--ui-bg-subtle)]">
                    <input type="radio" name="chat-move" checked={target === ''} onChange={() => setTarget('')} />
                    {t('shell.chats.move_private', 'No project (private)')}
                </label>
                {projects.map(p => (
                    <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1 hover:bg-[var(--ui-bg-subtle)]">
                        <input type="radio" name="chat-move" checked={target === p.id} onChange={() => setTarget(p.id)} />
                        <span className="truncate">{p.name}</span>
                    </label>
                ))}
            </fieldset>
        </Dialog>
    );
}
