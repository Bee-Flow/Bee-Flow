import { useDroppable } from '@dnd-kit/core';
import { Home, MoreHorizontal, PanelsTopLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type AnimationEventHandler, type RefObject } from 'react';
import { screenTabDroppableId } from './dnd';
import NavGroupsDialog from './NavGroupsDialog';
import MenuItem from './ScreenMenuItem';
import ScreenOrderMenuItems from './ScreenOrderMenuItems';
import { ScreenReportHost, ScreenReportItem } from './ScreenReport';
import { useScreenDrag, type ScreenDropHint } from './screenOrder';
import AppIcon from '@/components/icons/AppIcon';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import { useAppEditor } from '../state/AppEditorContext';
import { removeScreen, updateScreen } from '../state/definitionOps';
import { useScreenCreator } from './useScreenCreator';
import { focusScreen } from './screenPlacement';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import type React from 'react';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';
import type { NavDefinition } from '../runtime/shell/navModel';

/**
 * A screen pill wrapped as a drop target: dragging a canvas node (or a palette
 * component) onto it moves/inserts into that screen's first section (see
 * dnd.js computeDragEnd). The accent tint on hover reads as "drop here".
 */
interface DroppableTabProps {
    screenId: string;
    active: boolean;
    recent?: boolean;
    onRevealed: AnimationEventHandler<HTMLDivElement>;
    /** Reordering by dragging the tab itself (screenOrder.ts), and where a drop would land. */
    dragProps?: React.HTMLAttributes<HTMLDivElement>;
    dropHint?: ScreenDropHint | null;
    children?: React.ReactNode;
}

function DroppableTab({ screenId, active, recent = false, onRevealed, dragProps, dropHint = null, children }: DroppableTabProps) {
    const { setNodeRef, isOver } = useDroppable({
        id: screenTabDroppableId(screenId),
        data: { type: 'screentab', screenId },
    });
    return (
        <div
            ref={setNodeRef}
            data-screentab-over={isOver || undefined}
            data-screentab-active={active || undefined}
            // A screen the AI just added rings its pill — the chapter break of
            // the build film. Same class/clear cycle as a component cell.
            data-just-added={recent || undefined}
            data-screentab-drop={dropHint && dropHint.screenId === screenId ? (dropHint.after ? 'after' : 'before') : undefined}
            {...dragProps}
            className={`group relative flex shrink-0 items-center rounded-md transition-colors ${recent ? 'ase-added-pulse' : ''} data-[screentab-drop=before]:shadow-[inset_2px_0_0_var(--editor-accent)]! data-[screentab-drop=after]:shadow-[inset_-2px_0_0_var(--editor-accent)]!`}
            onAnimationEnd={recent ? onRevealed : undefined}
            style={{
                ...(active ? { background: 'var(--bg-card)', boxShadow: 'var(--shadow-sm)' } : undefined),
                ...(isOver ? { background: 'color-mix(in srgb, var(--editor-accent) 14%, transparent)' } : undefined),
            }}
        >
            {children}
        </div>
    );
}

/**
 * App Studio editor — the screen tabs as ONE PILL GROUP (Studio artboard 1b,
 * row 2: `bg-tertiary` r8 p2 · pills `padding 4px 10px` r6, the active one
 * `bg-card` + shadow-sm, 12px icons, the "+" as the last pill).
 *
 * One pill per screen (icon + name, a little Home badge on the home screen),
 * a + pill appending a screen, and a per-tab kebab menu: inline rename,
 * duplicate, move left/right (ScreenOrderMenuItems), set-as-home, manage
 * navigation, delete (disabled on the last screen — removeScreen refuses it
 * anyway). A tab can also be dragged to a new place (screenOrder.ts, native
 * drag so it never competes with the canvas drag below). All edits build the
 * next definition via definitionOps / structureOps and go through onCommit.
 *
 * Every pill is still a DROP TARGET (`useDroppable(screenTabDroppableId)` +
 * `data-screentab-over`, which dnd.js reads): dragging a canvas node or a
 * palette card onto a tab moves/inserts it into that screen's first section.
 *
 * `inline` renders the bare pill group for a host row (EditorToolRow); the
 * default keeps a full-width strip with its own bottom border, so the
 * component still stands on its own.
 */

interface ScreenTabsProps {
    onCommit: ((def: AppDefinition) => void) | undefined;
    inline?: boolean;
}

export default function ScreenTabs({ onCommit, inline = false }: ScreenTabsProps) {
    const { t } = useTranslation();
    const { definition, screenId, selectedNodeId, streamLock, recentlyAddedIds, dispatch } = useAppEditor();
    const screens = definition?.screens || [];

    const [menuFor, setMenuFor] = useState<string | null | undefined>(null);
    const [renamingId, setRenamingId] = useState<string | null | undefined>(null);
    const [renameValue, setRenameValue] = useState('');
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null | undefined>(null);
    const [managingNav, setManagingNav] = useState(false);
    const renameInputRef = useRef<HTMLInputElement>(null);
    // The open menu's anchor — set from the kebab's own click event, so no
    // ref map has to be read during render.
    const menuAnchorRef = useRef<EventTarget & HTMLButtonElement>(null);
    // Tab buttons, so a screen switch can scroll its tab into view.
    const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
    const drag = useScreenDrag(definition, onCommit, streamLock);

    useEffect(() => {
        if (renamingId) renameInputRef.current?.select();
    }, [renamingId]);

    // Whatever switches the screen — a tab click, ⌘K, a save notice's
    // "Show me", an AI turn — the strip must show WHICH tab is active, not
    // leave it scrolled out of sight past the strip's edge.
    useEffect(() => {
        const el = screenId != null ? tabRefs.current[screenId] : undefined;
        if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
    }, [screenId]);

    const creator = useScreenCreator(onCommit);

    const startRename = (screen: AppScreen) => {
        setMenuFor(null);
        setRenamingId(screen.id);
        setRenameValue(screen.name || '');
    };

    const commitRename = () => {
        const id = renamingId;
        setRenamingId(null);
        if (!id) return;
        const name = renameValue.trim();
        if (!name) return;
        const next = updateScreen(definition, id, { name });
        if (next !== definition) onCommit?.(next);
    };

    const handleSetHome = (id: string | undefined) => {
        setMenuFor(null);
        if ((definition as AppDefinition).homeScreenId === id) return;
        onCommit?.({ ...definition, homeScreenId: id });
    };

    const handleDelete = () => {
        const id = confirmDeleteId;
        setConfirmDeleteId(null);
        if (!id) return;
        const next = removeScreen(definition as AppDefinition, id);
        if (next !== definition) onCommit?.(next);
    };

    const deletingScreen = screens.find((s) => s.id === confirmDeleteId) || null;
    const menuScreen = menuFor ? screens.find((s) => s.id === menuFor) || null : null;
    const untitled = t('app_studio.screens.untitled', 'Screen');

    const strip = (
        /*
         * The pills scroll in their own row; the "+" stays pinned as the LAST
         * pill so adding a screen never requires scrolling first. The kebab
         * menu is an AnchoredMenu — a portal to <body> — because a menu
         * positioned inside a scroll container gets clipped by it
         * (`overflow-y: visible` next to `overflow-x: auto` computes to
         * `auto`, so the old top-full menu was cut off at the strip's edge no
         * matter where the overflow lived).
         */
        <div
            className="flex min-w-0 items-center gap-[2px] rounded-lg p-[2px] text-xs font-medium bg-[var(--bg-tertiary)]"
            data-testid="screen-tabs"
        >
            <div className="flex min-w-0 items-center gap-[2px] overflow-x-auto">
                {screens.map((screen) => {
                    const active = screen.id === screenId;
                    const isHome = definition?.homeScreenId === screen.id;
                    return (
                        <DroppableTab
                            key={screen.id}
                            screenId={screen.id as string}
                            active={active}
                            recent={recentlyAddedIds instanceof Set && recentlyAddedIds.has(screen.id as string)}
                            onRevealed={() => dispatch({ type: 'clear_recent_id', nodeId: screen.id as string })}
                            dragProps={drag.tabDragProps(screen.id as string, renamingId !== screen.id)}
                            dropHint={drag.hint}
                        >
                            <ScreenTabBody
                                screen={screen} active={active} isHome={isHome} untitled={untitled} t={t}
                                renaming={renamingId === screen.id} renameValue={renameValue} onRenameValue={setRenameValue}
                                onCommitRename={commitRename} onCancelRename={() => setRenamingId(null)} renameInputRef={renameInputRef}
                                tabRef={(el) => { tabRefs.current[screen.id as string] = el; }}
                                streamLock={streamLock} menuOpen={menuFor === screen.id}
                                onSelect={() => {
                                    if (definition && (screenId !== screen.id || (!selectedNodeId && screen.kind === 'code'))) {
                                        focusScreen({ def: definition, screenId: screen.id }, dispatch);
                                    }
                                }}
                                onStartRename={() => startRename(screen)}
                                onToggleMenu={(e) => {
                                    menuAnchorRef.current = e.currentTarget;
                                    setMenuFor(menuFor === screen.id ? null : screen.id);
                                }}
                            />
                        </DroppableTab>
                    );
                })}
            </div>

            <AddScreenPill creator={creator} />
            {creator.dialog}

            <AnchoredMenu
                open={!!menuScreen}
                onClose={() => setMenuFor(null)}
                anchorRef={menuAnchorRef}
                align="left"
                role="menu"
                minWidth={176}
                className="py-1 [background:var(--bg-secondary)]!"
            >
                {menuScreen ? (
                    <>
                        <MenuItem icon={Pencil} label={t('app_studio.screens.rename', 'Rename')} onClick={() => startRename(menuScreen)} />
                        {creator.fillItem(menuScreen, () => setMenuFor(null))}
                        <ScreenOrderMenuItems screen={menuScreen} definition={definition as AppDefinition} onCommit={onCommit} dispatch={dispatch} onDone={() => setMenuFor(null)} />
                        <MenuItem
                            icon={Home}
                            label={t('app_studio.screens.set_home', 'Set as home screen')}
                            disabled={definition?.homeScreenId === menuScreen.id}
                            onClick={() => handleSetHome(menuScreen.id)}
                        />
                        <ScreenReportItem screen={menuScreen} closeMenu={() => setMenuFor(null)} />
                        <MenuItem
                            icon={PanelsTopLeft}
                            label={t('app_studio.screens.manage_nav', 'Manage navigation…')}
                            onClick={() => {
                                setMenuFor(null);
                                setManagingNav(true);
                            }}
                        />
                        <MenuItem
                            icon={Trash2}
                            label={t('app_studio.screens.delete', 'Delete screen')}
                            danger
                            disabled={screens.length <= 1}
                            title={screens.length <= 1 ? t('app_studio.screens.last_screen', 'An app needs at least one screen') : undefined}
                            onClick={() => {
                                setMenuFor(null);
                                setConfirmDeleteId(menuScreen.id);
                            }}
                        />
                    </>
                ) : null}
            </AnchoredMenu>

            <ScreenReportHost onCommit={onCommit} />

            <NavGroupsDialog
                open={managingNav}
                definition={definition as NavDefinition | null}
                onCommit={onCommit}
                onClose={() => setManagingNav(false)}
            />

            <ConfirmDialog
                open={!!confirmDeleteId}
                title={t('app_studio.screens.delete_title', 'Delete “{name}”?', { name: deletingScreen?.name || t('app_studio.screens.this_screen', 'this screen') })}
                description={t('app_studio.screens.delete_desc', 'The screen and everything on it are removed from the app. You can undo this.')}
                confirmLabel={t('app_studio.screens.delete', 'Delete screen')}
                destructive
                onConfirm={handleDelete}
                onCancel={() => setConfirmDeleteId(null)}
            />
        </div>
    );

    if (inline) return strip;
    return (
        <div
            className="flex shrink-0 items-center border-b px-2 py-1.5 border-[var(--border-default)] bg-[var(--bg-primary)]"
        >
            {strip}
        </div>
    );
}

/** The + pill after the tabs: appends a screen. */
function AddScreenPill({ creator }: { creator: ReturnType<typeof useScreenCreator> }) {
    const { t } = useTranslation();
    const label = t('app_studio.screens.add', 'Add screen');
    return (
        <button
            type="button"
            onClick={creator.add}
            disabled={creator.disabled}
            aria-label={label}
            aria-haspopup={creator.available ? 'dialog' : undefined}
            title={creator.limit ?? label}
            className="inline-flex shrink-0 items-center rounded-md px-2 py-1 hover:bg-[var(--bg-card-hover)] disabled:opacity-50 text-[var(--text-tertiary)]"
        >
            <Plus className="h-3 w-3" />
        </button>
    );
}

interface ScreenTabBodyProps {
    screen: AppScreen;
    active: boolean;
    isHome: boolean;
    untitled: string;
    t: TranslateFn;
    renaming: boolean;
    renameValue: string;
    onRenameValue: (value: string) => void;
    onCommitRename: () => void;
    onCancelRename: () => void;
    renameInputRef: RefObject<HTMLInputElement | null>;
    tabRef: (el: HTMLButtonElement | null) => void;
    streamLock: boolean;
    menuOpen: boolean;
    onSelect: () => void;
    onStartRename: () => void;
    onToggleMenu: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

/** Inside one screen pill: the inline rename field, or the tab button and its kebab. */
function ScreenTabBody({
    screen, active, isHome, untitled, t, renaming, renameValue, onRenameValue, onCommitRename, onCancelRename,
    renameInputRef, tabRef, streamLock, menuOpen, onSelect, onStartRename, onToggleMenu,
}: ScreenTabBodyProps) {
    return renaming ? (
        <input
            ref={renameInputRef}
            value={renameValue}
            onChange={(e) => onRenameValue(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
                if (e.key === 'Enter') onCommitRename();
                else if (e.key === 'Escape') onCancelRename();
            }}
            aria-label={t('app_studio.screens.name_aria', 'Screen name')}
            className="mx-0.5 my-0.5 w-32 rounded border px-2 py-0.5 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-hover)] [background:var(--bg-secondary)] [border-color:var(--editor-accent)] [color:var(--text-primary)]!"
        />
    ) : (
        <>
            <button
                type="button"
                ref={tabRef}
                disabled={streamLock}
                onClick={onSelect}
                onDoubleClick={() => !streamLock && onStartRename()}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md py-1 pl-2.5 pr-1 disabled:opacity-50 ${active ? '[color:var(--text-primary)]' : '[color:var(--text-secondary)]'}`}
                aria-current={active ? 'page' : undefined}
            >
                {screen.icon ? <AppIcon name={String(screen.icon)} className="h-3 w-3 shrink-0" /> : null}
                <span className="max-w-[10rem] truncate">{screen.name || untitled}</span>
                {isHome ? (
                    <Home
                        className={`h-3 w-3 shrink-0 ${active ? '[color:var(--text-primary)]' : '[color:var(--text-tertiary)]'}`}
                        aria-label={t('app_studio.screens.home_aria', 'Home screen')}
                    />
                ) : null}
            </button>
            <button
                type="button"
                disabled={streamLock}
                aria-label={t('app_studio.screens.options_aria', 'Screen options for {name}', { name: screen.name || untitled })}
                title={t('app_studio.screens.options', 'Screen options')}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={onToggleMenu}
                onPointerDown={(e) => e.stopPropagation()}
                className={`mr-1 rounded p-0.5 transition-opacity hover:bg-[var(--bg-card-hover)] disabled:opacity-0 ${active || menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'} [color:var(--text-tertiary)]`}
            >
                <MoreHorizontal className="h-3 w-3" />
            </button>
        </>
    );
}
