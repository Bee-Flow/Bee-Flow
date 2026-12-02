/**
 * NotebookWorkspace — the universal, editor-agnostic workspace shell for
 * notebooks. It owns layout only: the header the page passes in (the editor
 * bar every document has), toggleable left/right drawers, a centered editor column (children), a
 * ⌘K command palette, banners and an overlays slot. It never imports a concrete
 * editor — the page passes the editor as `children` — so both engines work.
 *
 * The "bold" distraction-free feel comes from the drawers collapsing away to
 * leave the centered editor canvas; the editor centres its own content.
 */
import React, { useEffect, useMemo, useState, useCallback } from 'react';
import useTranslation from '@/hooks/useTranslation';
import useViewport from '@/hooks/useViewport';
import useDrawerState from './hooks/useDrawerState';
import useResizableWidth from './hooks/useResizableWidth';
import Drawer from './shell/Drawer';
import CommandPalette from './shell/CommandPalette';
import buildCommands from './shell/buildCommands';
import type { BuildCommandsContext } from './shell/buildCommands';

const LEFT_WIDTH = 272;

/** What the header may open and close: the two drawers and the command palette. */
interface WorkspaceView {
    left: { open: boolean; toggle: () => void };
    right: { open: boolean; toggle: () => void };
    openPalette: () => void;
}

interface DrawerSlot { label: string; node: React.ReactNode }

interface NotebookWorkspaceProps {
    /** The layout's own memory (open drawers, width): one per place the workspace shows. */
    variant?: string;
    header: (view: WorkspaceView) => React.ReactNode;
    leftDrawer?: DrawerSlot | null;
    rightDrawer?: (Omit<DrawerSlot, 'node'> & { node: (close: () => void) => React.ReactNode }) | null;
    /** Between the left drawer and the editor (the outline). */
    secondaryLeft?: React.ReactNode;
    /** Between the editor and the right drawer (the comments). */
    secondaryRight?: React.ReactNode;
    /** Passed to buildCommands; the shell adds the view toggles. */
    commandContext?: BuildCommandsContext | null;
    banners?: React.ReactNode;
    overlays?: React.ReactNode;
    /** The editor. */
    children?: React.ReactNode;
}

export default function NotebookWorkspace({
    variant = 'notebook', header, leftDrawer, rightDrawer, secondaryLeft = null, secondaryRight = null,
    commandContext = null, banners = null, overlays = null, children,
}: NotebookWorkspaceProps) {
    const { t } = useTranslation();
    const { isDesktop } = useViewport();
    const { leftOpen, rightOpen, toggleLeft: toggleLeftDesktop, toggleRight: toggleRightDesktop } = useDrawerState(variant);
    const { width: rightWidth, startDrag } = useResizableWidth({
        initial: 360, min: 300, max: 760, side: 'right', storageKey: `bf.workspace.${variant}.rightWidth`,
    });
    const [paletteOpen, setPaletteOpen] = useState(false);

    // Below desktop the drawers become overlays, one at a time, defaulting closed
    // so the editor canvas owns the screen. On desktop they're persistent push
    // panels remembered per surface.
    const [overlayDrawer, setOverlayDrawer] = useState<string | null>(null); // 'left' | 'right' | null
    const drawerMode = isDesktop ? 'push' : 'overlay';
    const leftEffectiveOpen = isDesktop ? leftOpen : overlayDrawer === 'left';
    const rightEffectiveOpen = isDesktop ? rightOpen : overlayDrawer === 'right';
    const closeOverlay = useCallback(() => setOverlayDrawer(null), []);
    const toggleLeft = useCallback(() => {
        if (isDesktop) toggleLeftDesktop();
        else setOverlayDrawer((d) => (d === 'left' ? null : 'left'));
    }, [isDesktop, toggleLeftDesktop]);
    const toggleRight = useCallback(() => {
        if (isDesktop) toggleRightDesktop();
        else setOverlayDrawer((d) => (d === 'right' ? null : 'right'));
    }, [isDesktop, toggleRightDesktop]);

    const hasRight = !!rightDrawer;
    // ⌘K / Ctrl+K toggles the palette, ⌘J / Ctrl+J the chat, from anywhere
    // in the workspace.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
            if (e.key === 'k' || e.key === 'K') {
                e.preventDefault();
                setPaletteOpen((p) => !p);
            } else if ((e.key === 'j' || e.key === 'J') && hasRight) {
                e.preventDefault();
                toggleRight();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [hasRight, toggleRight]);

    const commands = useMemo(() => {
        if (!commandContext) return [];
        return buildCommands({
            ...commandContext,
            t,
            onToggleLeft: leftDrawer ? toggleLeft : undefined,
            onToggleRight: rightDrawer ? toggleRight : undefined,
        });
    }, [commandContext, t, leftDrawer, rightDrawer, toggleLeft, toggleRight]);

    return (
        <div className="h-full flex flex-col bg-[var(--bg-primary)]">
            {/* The anchor the version history drawer opens below, so it never covers the bar. */}
            <div className="shrink-0" data-drawer-anchor="">
                {header({
                    left: { open: leftEffectiveOpen, toggle: toggleLeft },
                    right: { open: rightEffectiveOpen, toggle: toggleRight },
                    openPalette: () => setPaletteOpen(true),
                })}
            </div>

            {/* ── Banners ── */}
            {banners}

            {/* ── Body ── */}
            <div className="flex-1 flex overflow-hidden relative">
                {leftDrawer && (
                    <Drawer side="left" open={leftEffectiveOpen} width={LEFT_WIDTH} mode={drawerMode} onClose={closeOverlay} label={leftDrawer.label}>
                        {leftDrawer.node}
                    </Drawer>
                )}
                {/* Below desktop the outline and the comments float over the editor instead of squeezing it. */}
                {secondaryLeft && (isDesktop ? secondaryLeft : (
                    <div className="absolute inset-y-0 left-0 z-20 flex max-w-full shadow-2xl" data-testid="workspace-secondary-left">{secondaryLeft}</div>
                ))}
                <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[var(--bg-primary)]">
                    {children}
                </div>
                {secondaryRight && (isDesktop ? secondaryRight : (
                    <div className="absolute inset-y-0 right-0 z-20 flex max-w-full shadow-2xl bg-[var(--bg-primary)]" data-testid="workspace-secondary-right">{secondaryRight}</div>
                ))}
                {rightDrawer && (
                    <Drawer side="right" open={rightEffectiveOpen} width={isDesktop ? rightWidth : Math.min(rightWidth, 380)} resizable={isDesktop} mode={drawerMode} onResizeStart={startDrag} onClose={closeOverlay} label={rightDrawer.label}>
                        {rightDrawer.node(toggleRight)}
                    </Drawer>
                )}
            </div>

            {/* ── Command palette ── */}
            {commandContext && (
                <CommandPalette
                    open={paletteOpen}
                    onClose={() => setPaletteOpen(false)}
                    commands={commands}
                    placeholder={t('notebooks.command_palette_placeholder', 'Type a command…')}
                    emptyText={t('notebooks.command_palette_empty', 'No matching commands')}
                />
            )}

            {overlays}
        </div>
    );
}
