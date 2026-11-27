import { useEffect, useRef, useState } from 'react';
import { FolderInput, Pencil, Pin, PinOff, Tag, Trash2, Users, X } from 'lucide-react';
import type { Project } from '@/api/queries/projects';
import CreateLabelInline from '@/components/shell/sidebar/CreateLabelInline';
import EditLabelInline, { type ConvLabel } from '@/components/shell/sidebar/EditLabelInline';
import type { ConvRowHandlers } from '@/components/shell/sidebar/RecentChats';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { IconButton } from '@/ui/IconButton';
import { Menu } from '@/ui/Menu';
import { displayChatTitle } from '@/utils/chatTitle';
import type { ChatRow } from './chatFilters';

/** What a chat's menu on the Chats place can do: the sidebar row's handlers, without Pin (the page has its own). */
export type ChatRowHandlers = Partial<Omit<ConvRowHandlers, 'onPinConversation' | 'activeProjectId'>>;

/** The label ids a chat carries; none when its JSON cannot be read. */
function labelIdsOf(chat: ChatRow): string[] {
    try {
        const ids: unknown = JSON.parse(chat.labels_json || '[]');
        return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
}

/** A label's colour as a dot: an SVG fill, so no inline style is needed. */
function LabelDot({ color }: { color: string }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 8 8" className="size-2 shrink-0"><circle cx="4" cy="4" r="4" fill={color} /></svg>
    );
}

/** The labels on a chat row: a dot and the name of each (at most two, then "+n"). */
export function LabelChips({ chat, labels }: { chat: ChatRow; labels: readonly ConvLabel[] }) {
    const applied = labelIdsOf(chat).map(id => labels.find(l => l.id === id)).filter((l): l is ConvLabel => !!l);
    if (applied.length === 0) return null;
    return (
        <span className={cx('flex max-w-[220px] items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)} title={applied.map(l => l.name).join(', ')}>
            {applied.slice(0, 2).map(l => (
                <span key={l.id} className="inline-flex min-w-0 items-center gap-1"><LabelDot color={l.color} /><span className="truncate">{l.name}</span></span>
            ))}
            {applied.length > 2 && <span>+{applied.length - 2}</span>}
        </span>
    );
}

type Open = null | 'rename' | 'labels' | 'move';

interface ChatRowMenuProps {
    chat: ChatRow;
    projects: readonly Project[];
    handlers: ChatRowHandlers;
    onPin?: ((chat: ChatRow) => unknown) | null;
    onDelete: () => void;
}

/**
 * The ⋯ menu of a chat on the Chats place: everything the sidebar row offers,
 * for every chat and not only the eight newest (LOSS-AUDIT 2.2). Rename,
 * Labels and Move to project open a short dialog each.
 */
export default function ChatRowMenu({ chat, projects, handlers, onPin, onDelete }: ChatRowMenuProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState<Open>(null);
    const title = displayChatTitle(chat.title, t);
    const close = () => setOpen(null);
    const items = [
        ...(onPin ? [{ id: 'pin', label: chat.pinned ? t('shell.chats.unpin', 'Unpin') : t('shell.chats.pin', 'Pin'), icon: chat.pinned ? PinOff : Pin, onSelect: () => { onPin(chat); } }] : []),
        ...(handlers.onRenameConversation ? [{ id: 'rename', label: t('shell.chats.rename', 'Rename'), icon: Pencil, onSelect: () => setOpen('rename') }] : []),
        ...(handlers.onLabelConversation ? [{ id: 'labels', label: t('shell.chats.labels', 'Labels'), icon: Tag, onSelect: () => setOpen('labels') }] : []),
        ...(handlers.onMoveToProject && (projects.length > 0 || chat.project_id) ? [{ id: 'move', label: t('shell.chats.move', 'Move to project'), icon: FolderInput, onSelect: () => setOpen('move') }] : []),
        // Sharing publishes the chat to the project's members (and re-encrypts
        // it): offered only once it is filed in a project, so the target is clear.
        ...(handlers.onShareToProject && chat.project_id ? [{
            id: 'share',
            label: chat.shared_scope === 'project' ? t('projects.unshare_thread') : t('projects.share_thread'),
            icon: Users,
            onSelect: () => { void handlers.onShareToProject?.(chat); },
        }] : []),
        { id: 'delete', label: t('shell.chats.delete', 'Delete'), icon: Trash2, danger: true, onSelect: onDelete },
    ];
    return (
        <>
            <Menu label={t('shell.chats.more', 'More for {title}', { title })} items={items} />
            {open === 'rename' && <RenameDialog chat={chat} onClose={close} onRename={(next) => handlers.onRenameConversation?.(chat, next)} />}
            {open === 'labels' && <LabelsDialog chat={chat} handlers={handlers} onClose={close} />}
            {open === 'move' && <MoveDialog chat={chat} projects={projects} onClose={close} onMove={(p) => handlers.onMoveToProject?.(chat, p)} />}
        </>
    );
}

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

function LabelsDialog({ chat, handlers, onClose }: { chat: ChatRow; handlers: ChatRowHandlers; onClose: () => void }) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState<string | null>(null);
    const labels = handlers.conversationLabels ?? [];
    const on = new Set(labelIdsOf(chat));
    return (
        <Dialog open onClose={onClose} title={t('shell.chats.labels_title', 'Labels')} cancelLabel={t('shell.chats.done', 'Done')}>
            <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={t('shell.chats.labels_title', 'Labels')}>
                {labels.length === 0 && <li className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('sidebar.no_labels_yet')}</li>}
                {labels.map(label => editing === label.id ? (
                    <li key={label.id}>
                        <EditLabelInline label={label} t={t} onCancel={() => setEditing(null)} onSave={(id, updates) => { void handlers.onEditLabel?.(id, updates); setEditing(null); }} />
                    </li>
                ) : (
                    <li key={label.id} className="flex items-center gap-1">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1 hover:bg-[var(--ui-bg-subtle)]">
                            <input type="checkbox" checked={on.has(label.id)} onChange={() => { void handlers.onLabelConversation?.(chat, label.id); }} />
                            <LabelDot color={label.color} />
                            <span className="truncate">{label.name}</span>
                        </label>
                        {handlers.onEditLabel && <IconButton icon={Pencil} size="sm" label={t('sidebar.edit_label', 'Edit label')} onClick={() => setEditing(label.id)} />}
                        {handlers.onDeleteLabel && <IconButton icon={X} size="sm" label={t('sidebar.delete_label', 'Delete label')} onClick={() => { void handlers.onDeleteLabel?.(label.id); }} />}
                    </li>
                ))}
            </ul>
            {handlers.onCreateLabel && <CreateLabelInline t={t} onCreateLabel={handlers.onCreateLabel} />}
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
