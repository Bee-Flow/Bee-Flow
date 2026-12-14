import { useDndMonitor } from '@dnd-kit/core';
import { useCallback, useState } from 'react';
import AppFontLoader from '../runtime/AppFontLoader';
import AppShell from '../runtime/AppShell';
import { useAppEditor } from '../state/AppEditorContext';
import type { PointerEventHandler, ReactNode, RefObject } from 'react';
import type { AppDefinition } from '../inspector/appDefinition';
import type { UserMenuViewer } from '../runtime/shell/UserMenu';

/** True from the moment a drag starts on the canvas until it ends. */
function useDragging() {
    const [dragging, setDragging] = useState(false);
    useDndMonitor({
        onDragStart: () => setDragging(true),
        onDragEnd: () => setDragging(false),
        onDragCancel: () => setDragging(false),
    });
    return dragging;
}

interface EditCanvasFrameProps {
    /** The one scroller of the edit canvas (selection marquee, build camera, section lookup). */
    surfaceRef: RefObject<HTMLDivElement | null>;
    definition: AppDefinition | null;
    screenId: string | null | undefined;
    appId: string | null;
    previewRole: string | null;
    /** The 'View as' user: the shell's user menu shows them, as in the Preview. */
    previewUser: unknown;
    onSurfacePointerDown?: PointerEventHandler<HTMLDivElement>;
    children: ReactNode;
}

/**
 * The edit canvas inside the app's own shell: navigation, brand, footer, the page ground, the
 * appearance and the design's font, the same as the Preview draws them, so a screen is built
 * in the product it will be. Only the screen itself is editable; a nav item switches the
 * screen being edited and the shell is never selectable.
 *
 * The shell's <main> holds the surface as a flex child of its height, so <main> itself never
 * overflows and the surface stays the canvas's single scroller.
 */
export default function EditCanvasFrame({
    surfaceRef, definition, screenId, appId, previewRole, previewUser, onSurfacePointerDown, children,
}: EditCanvasFrameProps) {
    const { dispatch } = useAppEditor();
    const dragging = useDragging();
    const onNavigate = useCallback(
        (target: string) => dispatch({ type: 'set_screen', screenId: target }),
        [dispatch],
    );
    return (
        // `isolate`: whatever the app stacks inside (a mega menu, a corner menu) stays under the
        // stream-lock shield and the build banner of the canvas.
        <div className="h-full min-h-0 isolate" data-edit-canvas="true">
            <AppFontLoader definition={definition} />
            <AppShell
                definition={definition}
                screenId={screenId}
                onNavigate={onNavigate}
                viewer={(previewUser as UserMenuViewer | null) || null}
                appId={appId}
                previewRole={previewRole}
                editorSidebar
            >
                <div
                    ref={surfaceRef}
                    className="ase-surface"
                    data-ase-dragging={dragging || undefined}
                    onPointerDown={onSurfacePointerDown}
                >
                    {children}
                </div>
            </AppShell>
        </div>
    );
}
