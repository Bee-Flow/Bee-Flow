import { Check, FolderOpen, MoreHorizontal, Pencil, Pin, PinOff, Tag, Trash2, Users, X } from 'lucide-react';
import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import CreateLabelInline from './CreateLabelInline';
import DeleteConversationDialog from './DeleteConversationDialog';
import EditLabelInline from './EditLabelInline';
import type { ConvLabel } from './EditLabelInline';
import type { DeleteResult, SidebarConversation } from './sidebarConversations';
import { CONV_ROW, ROW_ACTIVE, ROW_IDLE } from './sidebarTokens';
import type { Project } from '@/api/queries/projects';
import { isImeEnter } from '@/components/projects/workspace/chat/ime';
import { focusOpenedChat } from '@/AgentHub/keepComposerFocus';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import useOutsideDismiss from '@/hooks/useOutsideDismiss';
import { displayChatTitle } from '@/utils/chatTitle';
import type { TranslateFn } from '@/hooks/useTranslation';
import { projectChipStyle, projectIcon } from '../../projects/workspace/projectVisuals';
import useConfirm from '../../shared/useConfirm';

type ConvRowConversation = SidebarConversation & {
    title?: string | null;
    labels_json?: string | null;
    shared_scope?: string | null;
};

export interface ConvRowProps {
    conv: ConvRowConversation;
    t: TranslateFn;
    active: boolean;
    selectConv: (conv: ConvRowConversation) => unknown;
    deleteConv: (conv: ConvRowConversation) => DeleteResult;
    conversationLabels?: ConvLabel[];
    projects?: Project[];
    activeProjectId?: string;
    onRenameConversation?: (conv: ConvRowConversation, title: string) => unknown;
    onPinConversation?: (conv: ConvRowConversation) => unknown;
    onLabelConversation?: (conv: ConvRowConversation, labelId: string) => unknown;
    onDeleteLabel?: (labelId: string) => unknown;
    onEditLabel?: (labelId: string, updates: { name: string; color: string }) => unknown;
    onCreateLabel?: (name: string, color: string) => unknown;
    onMoveToProject?: (conv: ConvRowConversation, project: Project | null) => unknown;
    onShareToProject?: (conv: ConvRowConversation) => unknown;
    agentBadge?: { icon?: string; avatarUrl?: string; name?: string } | null;
}

/** The labels a conversation carries, in its own order; none when its JSON cannot be read. */
function appliedLabels(labelsJson: string | null | undefined, conversationLabels: ConvLabel[] | null | undefined): ConvLabel[] {
    try {
        const ls = JSON.parse(labelsJson || '[]');
        return ls.map((lid: string) => (conversationLabels || []).find((x: ConvLabel) => x.id === lid)).filter(Boolean);
    } catch {
        return [];
    }
}

/** Label dots on a conversation row. */
function LabelDots({ applied }: { applied: ConvLabel[] }) {
    if (!applied.length) return null;
    return (
        <div className="flex items-center gap-1 flex-shrink-0 max-w-[55%] overflow-hidden">
            {/* Show the first applied label as a readable name-pill and any
                extras as larger dots, so the applied state is actually
                visible instead of an easily-missed 8px dot (BFSF-212). */}
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[length:var(--ui-text-xs)] font-medium truncate"
                  style={{ background: `${applied[0].color}22`, color: applied[0].color, border: `1px solid ${applied[0].color}` }}
                  title={applied.map((l: ConvLabel) => l.name).join(', ')}>
                <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: applied[0].color }} />
                {applied[0].name}
            </span>
            {applied.slice(1).map((l: ConvLabel) => (
                <span key={l.id} className="w-2.5 h-2.5 rounded-full flex-shrink-0 ring-1 ring-white/50" style={{ background: l.color }} title={l.name} />
            ))}
        </div>
    );
}

/* ─── Conversation row (module-level to avoid closure issues in minified builds) ─── */
const ConvRow = ({
    conv, t, active,
    selectConv, deleteConv,
    conversationLabels, projects, activeProjectId,
    onRenameConversation, onPinConversation, onLabelConversation,
    onDeleteLabel, onEditLabel, onCreateLabel, onMoveToProject, onShareToProject,
    agentBadge,
}: ConvRowProps) => {
    const [showMenu, setShowMenu] = useState<boolean>(false);
    // Right-click opens this same menu where the pointer is (a portal, so no ancestor moves or clips it).
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
    useAdjustOnChange([showMenu], () => { if (!showMenu) setMenuAt(null); });
    const fmt = useLocaleFormat();
    const [isRenaming, setIsRenaming] = useState<boolean>(false);
    const [renameValue, setRenameValue] = useState<string>(conv.title || '');
    const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const { confirm, confirmDialog } = useConfirm();
    const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

    // Close menu on outside click
    useOutsideDismiss(menuRef, () => setShowMenu(false), { enabled: showMenu, defer: false });

    // Focus input when rename starts
    useEffect(() => {
        if (isRenaming && inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
        }
    }, [isRenaming]);

    // The menu under the button, or (right-click) in a portal at the pointer, kept inside the window.
    const inPlace = (node: React.ReactElement) => (menuAt ? createPortal(node, document.body) : node);
    const pointerMenuRef = (el: HTMLDivElement | null) => {
        menuRef.current = el;
        if (!el || !menuAt) return;
        el.style.left = `${Math.max(8, Math.min(menuAt.x, window.innerWidth - el.offsetWidth - 8))}px`;
        el.style.top = `${Math.max(8, Math.min(menuAt.y, window.innerHeight - el.offsetHeight - 8))}px`;
    };

    const handleRename = () => {
        const trimmed = renameValue.trim();
        if (trimmed && trimmed !== conv.title) {
            onRenameConversation?.(conv, trimmed);
        }
        setIsRenaming(false);
    };

    const handlePin = () => {
        onPinConversation?.(conv);
        setShowMenu(false);
    };

    if (isRenaming) {
        return (
            <div className={`${CONV_ROW} pr-2`}>
                <input
                    ref={inputRef}
                    value={renameValue}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRenameValue(e.target.value)}
                    onBlur={handleRename}
                    onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                        if (isImeEnter(e)) return;
                        if (e.key === 'Enter') handleRename();
                        if (e.key === 'Escape') { setRenameValue(conv.title || ''); setIsRenaming(false); }
                    }}
                    className="flex-1 text-[13px] bg-[var(--bg-card)] border border-[var(--accent-primary)] rounded px-1.5 py-0.5 outline-none text-[var(--text-primary)] min-w-0"
                    onClick={(e: React.MouseEvent<HTMLInputElement>) => e.stopPropagation()}
                />
            </div>
        );
    }

    return (
        <div
            // A click inside the pointer menu (a portal) bubbles here through React: it must not open the chat.
            onClick={() => { if (!menuAt) selectConv(conv); }}
            // Reachable and openable from the keyboard, like every other row of the menu.
            role="link"
            tabIndex={0}
            aria-current={active ? 'page' : undefined}
            onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
                // Opened from the keyboard, the focus goes on into the conversation (its message box).
                if (e.key === 'Enter' && e.target === e.currentTarget) { selectConv(conv); focusOpenedChat(); }
            }}
            className={`group ${CONV_ROW} ${active ? ROW_ACTIVE : ROW_IDLE}`}
            onContextMenu={(e: React.MouseEvent<HTMLDivElement>) => { e.preventDefault(); setMenuAt({ x: e.clientX, y: e.clientY }); setShowMenu(true); }}
            // The full title (the row cuts it off), and when it last changed.
            title={conv.updated_at ? `${displayChatTitle(conv.title, t)} · ${fmt.dateTime(conv.updated_at)}` : displayChatTitle(conv.title, t)}
            data-testid={`conv-row-${conv.id}`}
        >
            {/* Under Pinned every row starts with one icon of the same width (PinnedPlaces): a chat's is its agent, or the pin. */}
            {conv.pinned && !agentBadge && <span aria-hidden="true" className="mr-0.5 grid w-5 shrink-0 place-items-center text-[var(--ui-text-subtle)]"><Pin className="size-3.5 -rotate-45" /></span>}
            {/* Label dots */}
            <LabelDots applied={appliedLabels(conv.labels_json, conversationLabels)} />
            {/* Agent avatar to the left */}
            {agentBadge && (
                <div className={`${conv.pinned ? 'mr-0.5 size-5' : 'size-6'} rounded-md flex-shrink-0 overflow-hidden flex items-center justify-center text-[11px] font-bold ring-1 ${agentBadge.avatarUrl ? 'ring-black/8 bg-[var(--bg-tertiary)]' : 'ring-black/8 bg-gradient-to-br from-[var(--accent-primary)]/10 to-[var(--accent-primary)]/25 text-[var(--accent-primary)]'}`}>
                    {agentBadge.avatarUrl ? (
                        <img src={agentBadge.avatarUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
                    ) : (
                        <span className="leading-none">{agentBadge.icon}</span>
                    )}
                </div>
            )}
            <span className={`text-[length:var(--ui-text-md)] truncate flex-1 leading-snug min-w-0 text-[var(--ui-text)] ${active ? 'font-medium' : ''}`}>
                {displayChatTitle(conv.title, t)}
            </span>
            {/* Which project this chat is filed under. Project chats are no
                longer hidden from the general lists, so the chip is what keeps
                the filing visible — otherwise they would look identical to
                unfiled ones. Suppressed while inside that project, where every
                row would carry the same chip. */}
            {(() => {
                if (!conv.project_id || activeProjectId === conv.project_id) return null;
                const p = projects?.find((pr: Project) => pr.id === conv.project_id);
                if (!p) return null;
                // The colour goes through the same check as everywhere a
                // project is painted; any editor can set it, every member sees it.
                return (
                    <span
                        className="flex-shrink-0 text-[length:var(--ui-text-xs)] px-1 py-px rounded flex items-center gap-0.5 max-w-[80px]"
                        style={projectChipStyle(p.color)}
                        title={t('sidebar.conv_in_project', 'In project: {name}', { name: p.name })}
                    >
                        <span aria-hidden="true">{projectIcon(p.icon)}</span>
                        <span className="truncate">{p.name}</span>
                    </span>
                );
            })()}
            {/* Three-dot menu */}
            <div className="relative" ref={menuAt ? undefined : menuRef}>
                <button
                    onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); setShowMenu((v: boolean) => !v); }}
                    // Out of the way until the row is hovered or the button has the focus: hidden by
                    // opacity alone it still took the width of the title.
                    className={`${showMenu ? 'opacity-100 w-auto p-1' : 'opacity-0 w-0 p-0 overflow-hidden'} group-hover:opacity-100 group-hover:w-auto group-hover:p-1 focus:opacity-100 focus:w-auto focus:p-1 text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-sm)] transition-opacity flex-shrink-0`}
                    title={t('sidebar.options', 'Options')}
                    aria-label={t('sidebar.options', 'Options')}
                    aria-expanded={showMenu}
                    data-testid={`conv-options-${conv.id}`}
                >
                    <MoreHorizontal className="w-4 h-4" />
                </button>
                {showMenu && inPlace(
                    <div
                        ref={menuAt ? pointerMenuRef : undefined}
                        className={`${menuAt ? 'fixed z-[2000]' : 'absolute right-0 top-full mt-1 z-50'} w-56 rounded-[var(--ui-radius-lg)] border overflow-hidden bg-[var(--ui-bg-surface)] border-[var(--ui-border)] shadow-[var(--ui-shadow-float)] [animation:sidebarMenuIn_var(--ui-motion-fast)_var(--ui-ease)]`}
                    >
                        <div className="p-1">
                            {/* Pin / Unpin */}
                            <button
                                onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); handlePin(); }}
                                className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[length:var(--ui-text-sm)] hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-sm)] transition-colors text-left text-[var(--text-primary)]"
                            >
                                {conv.pinned
                                    ? <><PinOff className="w-3.5 h-3.5" /> {t('sidebar.unpin')}</>
                                    : <><Pin className="w-3.5 h-3.5" /> {t('sidebar.pin_to_top')}</>
                                }
                            </button>
                            {/* Rename */}
                            <button
                                onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); setShowMenu(false); setIsRenaming(true); }}
                                className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[length:var(--ui-text-sm)] hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-sm)] transition-colors text-left text-[var(--text-primary)]"
                            >
                                <Pencil className="w-3.5 h-3.5" /> {t('sidebar.rename')}
                            </button>
                            {/* Labels */}
                            <div className="mx-1 my-1 border-t border-[var(--border-subtle)]" />
                            <div className="px-2.5 py-1 text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-subtle)] flex items-center gap-1.5">
                                <Tag className="w-3 h-3" /> {t('sidebar.labels')}
                            </div>
                            <div className="max-h-40 overflow-y-auto">
                                {(conversationLabels || []).map((label: ConvLabel) => {
                                    if (editingLabelId === label.id) {
                                        return <EditLabelInline key={label.id} label={label} onSave={(id: string, updates: { name: string; color: string }) => { onEditLabel?.(id, updates); setEditingLabelId(null); }} onCancel={() => setEditingLabelId(null)} t={t} />;
                                    }
                                    const convLabels = (() => { try { return JSON.parse(conv.labels_json || '[]'); } catch { return []; } })();
                                    const has = convLabels.includes(label.id);
                                    return (
                                        <div key={label.id} className="group/lbl flex items-center">
                                            <button
                                                onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); onLabelConversation?.(conv, label.id); }}
                                                className="flex-1 flex items-center gap-2 px-2.5 py-1.5 text-[length:var(--ui-text-sm)] hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-sm)] transition-colors text-left text-[var(--text-primary)] min-w-0"
                                            >
                                                <div className="w-2.5 h-2.5 rounded-full flex-shrink-0 ring-1 ring-black/10" style={{ background: label.color }} />
                                                <span className="flex-1 truncate">{label.name}</span>
                                                {has && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)] flex-shrink-0" />}
                                            </button>
                                            <button
                                                onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); setEditingLabelId(label.id); }}
                                                className="p-1 text-[var(--text-tertiary)] hover:text-[var(--accent-primary)] rounded transition-all flex-shrink-0 opacity-0 group-hover/lbl:opacity-100"
                                                title={t('sidebar.edit_label', 'Edit label')}
                                                aria-label={t('sidebar.edit_label', 'Edit label')}
                                            >
                                                <Pencil className="w-2.5 h-2.5" />
                                            </button>
                                            <button
                                                onClick={async (e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); if (await confirm({ title: t('sidebar.delete_label_confirm', 'Delete label "{name}"?', { name: label.name }), confirmLabel: t('common.delete', 'Delete'), destructive: true })) onDeleteLabel?.(label.id); }}
                                                className="p-1 mr-1 text-[var(--text-tertiary)] hover:text-red-500 rounded transition-all flex-shrink-0 opacity-0 group-hover/lbl:opacity-100"
                                                title={t('sidebar.delete_label', 'Delete label')}
                                                aria-label={t('sidebar.delete_label', 'Delete label')}
                                            >
                                                <X className="w-2.5 h-2.5" />
                                            </button>
                                        </div>
                                    );
                                })}
                                {(conversationLabels || []).length === 0 && (
                                    <div className="px-2.5 py-1.5 text-[length:var(--ui-text-xs)] text-[var(--text-tertiary)] italic">{t('sidebar.no_labels_yet')}</div>
                                )}
                            </div>
                            {/* Create new label inline */}
                            <CreateLabelInline onCreateLabel={onCreateLabel} t={t} />
                            {/* Move to project */}
                            {(projects || []).length > 0 && (
                                <>
                                    <div className="mx-1 my-1 border-t border-[var(--border-subtle)]" />
                                    <div className="px-2.5 py-1 text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-subtle)] flex items-center gap-1.5">
                                        <FolderOpen className="w-3 h-3" aria-hidden="true" /> {t('shell.chats.move', 'Move to project')}
                                    </div>
                                    {conv.project_id && (
                                        <button
                                            onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); onMoveToProject?.(conv, null); setShowMenu(false); }}
                                            className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[length:var(--ui-text-sm)] hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-sm)] transition-colors text-left text-[var(--text-secondary)]"
                                        >
                                            <X className="w-3.5 h-3.5" /> {t('sidebar.remove_from_project')}
                                        </button>
                                    )}
                                    {(projects || []).filter((p: Project) => p.id !== conv.project_id).map((p: Project) => (
                                        <button
                                            key={p.id}
                                            onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); onMoveToProject?.(conv, p); setShowMenu(false); }}
                                            className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[length:var(--ui-text-sm)] hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-sm)] transition-colors text-left text-[var(--text-primary)]"
                                        >
                                            <div className="w-4 h-4 rounded flex items-center justify-center text-[10px] flex-shrink-0" style={{ background: (p.color || '#6366f1') + '20' }}>
                                                {p.icon || '📁'}
                                            </div>
                                            <span className="truncate">{p.name}</span>
                                        </button>
                                    ))}
                                </>
                            )}
                            {/* Share into the project this chat is filed under.
                                Separate from "move to project" on purpose:
                                filing is private bookkeeping, sharing publishes
                                the conversation to every member and re-encrypts
                                it. Conflating the two would share people's chats
                                without them asking. Only offered once the chat
                                is already in a project, so the target is
                                unambiguous. */}
                            {conv.project_id && onShareToProject && (
                                <>
                                    <div className="mx-1 my-1 border-t border-[var(--border-subtle)]" />
                                    <button
                                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); onShareToProject(conv); setShowMenu(false); }}
                                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[length:var(--ui-text-sm)] hover:bg-[var(--ui-bg-hover)] rounded-[var(--ui-radius-sm)] transition-colors text-left text-[var(--text-secondary)]"
                                    >
                                        <Users className="w-3.5 h-3.5" />
                                        {conv.shared_scope === 'project'
                                            ? t('projects.unshare_thread')
                                            : t('projects.share_thread')}
                                    </button>
                                </>
                            )}
                            {/* Delete */}
                            <div className="mx-1 my-1 border-t border-[var(--border-subtle)]" />
                            <button
                                onClick={(e: React.MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); setConfirmDelete(true); setShowMenu(false); }}
                                className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[length:var(--ui-text-sm)] hover:bg-[var(--ui-danger-soft)] rounded-[var(--ui-radius-sm)] transition-colors text-left text-red-500"
                                data-testid={`conv-delete-${conv.id}`}
                            >
                                <Trash2 className="w-3.5 h-3.5" /> {t('common.delete')}
                            </button>
                        </div>
                    </div>
                )}
            </div>
            {/* React bubbles the portal's clicks to this row, and a click in the dialog must not select the conversation. */}
            <span onClick={(e: React.MouseEvent<HTMLSpanElement>) => e.stopPropagation()} onMouseDown={(e: React.MouseEvent<HTMLSpanElement>) => e.stopPropagation()}>{confirmDialog}<DeleteConversationDialog open={confirmDelete} conversationId={conv.id} onCancel={() => setConfirmDelete(false)} onDelete={() => deleteConv(conv)} /></span>
        </div>
    );
};

export default ConvRow;
