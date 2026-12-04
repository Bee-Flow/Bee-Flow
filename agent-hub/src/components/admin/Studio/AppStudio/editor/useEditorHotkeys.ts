import { useEffect, useRef } from 'react';
import type { AppDefinition } from '../inspector/appDefinition';
import { getClipboard, hasClipboard, pasteNodes, serializeNodes, setClipboard } from '../state/clipboard';
import type { PasteTarget } from '../state/clipboard';
import { useAppEditor } from '../state/AppEditorContext';
import type { AppEditorValue } from '../state/appEditorState';
import { findNode, moveNode, removeNode } from '../state/definitionOps';
import { duplicateNodes } from '../state/selectionOps';
import { selectionRoots } from './nodeWrapper/nodeWrapperModel';

interface HotkeyHandlers {
    enabled?: boolean;
    /** The edit canvas is the visible view; selection-scoped keys act on what the user can see. */
    canvasVisible?: boolean;
    onUndo?: () => void;
    onRedo?: () => void;
    onFlush?: () => unknown;
    onCommit?: (def: AppDefinition | null) => void;
    onCommandPalette?: () => void;
    onTogglePresenter?: () => void;
}

/** What the key handler reads: the handlers plus the editor state, refreshed every render. */
type HotkeyContext = HotkeyHandlers & Pick<AppEditorValue, 'definition' | 'selectedNodeId' | 'selectedNodeIds' | 'screenId' | 'mode' | 'streamLock' | 'dispatch'>;

/**
 * App Studio editor — window-level keyboard shortcuts.
 *
 * Adapted from AITasksDesigner/Builder/useBuilderHotkeys.js: undo/redo/save
 * stay global even while typing (one coalesced, draft-level history beats
 * two competing undo systems — same model as Figma/Miro/n8n); everything
 * that acts on the CANVAS SELECTION is suppressed inside inputs/textareas/
 * contenteditables so Delete deletes characters, arrows move the caret and
 * Escape dismisses native dropdowns. All shortcuts pause while streamLock
 * is on (the AI owns the draft) and structural edits require edit mode.
 *
 *   Cmd/Ctrl+Z              undo         (global)
 *   Shift+Cmd+Z / Cmd+Y     redo         (global)
 *   Cmd/Ctrl+S              flush save   (global, preventDefault)
 *   Cmd/Ctrl+K              command palette (global — even while typing)
 *   Cmd/Ctrl+C             copy the selection to the in-memory clipboard
 *   Cmd/Ctrl+X             cut the selection (copy + remove, one commit)
 *   Cmd/Ctrl+V             paste after the anchor (re-id'd, selected + pulsed)
 *   Delete / Backspace      remove the whole selection (never while typing)
 *   Cmd/Ctrl+D              duplicate + select the clone (preventDefault)
 *   Escape                  deselect
 *   ArrowUp / ArrowDown     select previous / next sibling
 *   Alt+ArrowUp / Down      move the node within its parent
 *
 * Copy/cut/paste act on the CANVAS SELECTION so they are suppressed while
 * typing (native clipboard wins in inputs) and, like every structural edit,
 * pause under streamLock and require edit mode.
 */

function isTyping(target: HTMLElement | null | undefined): boolean {
    const tag = target?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target?.isContentEditable;
}

const DIALOG_SELECTOR = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],dialog';
const CONTROL_SELECTOR = 'button,a[href],summary,[role="button"],[role="switch"],[role="checkbox"],[role="radio"],[role="tab"],[role="menuitem"],[role="slider"]';

/**
 * Whether a key aimed at `target` belongs to something other than the canvas
 * selection: an open dialog or menu, or a control (a toggle, a button) the user
 * just used outside the canvas. Canvas nodes are focusable wrappers inside
 * `[data-node-id]`, so a node clicked on the canvas still takes Delete.
 */
function isOutsideCanvasControl(target: Element | null | undefined): boolean {
    if (!target || typeof target.closest !== 'function') return false;
    if (target.closest(DIALOG_SELECTOR)) return true;
    return !!target.closest(CONTROL_SELECTOR) && !target.closest('[data-node-id]');
}

export default function useEditorHotkeys({ enabled = true, canvasVisible = true, onUndo, onRedo, onFlush, onCommit, onCommandPalette, onTogglePresenter }: HotkeyHandlers) {
    const {
        definition, selectedNodeId, selectedNodeIds, screenId, mode, streamLock, dispatch,
    } = useAppEditor() as AppEditorValue;

    // One listener for the component's lifetime; reads everything via a ref
    // refreshed after every render (key events always fire after effects).
    const ctxRef = useRef<HotkeyContext | null>(null);
    useEffect(() => {
        ctxRef.current = {
            enabled, canvasVisible, onUndo, onRedo, onFlush, onCommit, onCommandPalette, onTogglePresenter,
            definition, selectedNodeId, selectedNodeIds, screenId, mode, streamLock, dispatch,
        };
    });

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const c = ctxRef.current;
            if (!c || !c.enabled) return;
            const meta = e.metaKey || e.ctrlKey;
            const key = e.key;
            const lower = typeof key === 'string' ? key.toLowerCase() : '';

            // Presenter mode (Shift+P) — BEFORE the streamLock bail: presenting
            // is exactly what you do during a build. Never while typing, and
            // plain P stays free.
            if (!meta && e.shiftKey && lower === 'p' && c.onTogglePresenter && !isTyping(e.target as HTMLElement | null)) {
                e.preventDefault();
                c.onTogglePresenter();
                return;
            }
            if (c.streamLock) return;

            if (meta && lower === 'z' && !e.shiftKey) {
                e.preventDefault();
                c.onUndo?.();
                return;
            }
            if (meta && ((lower === 'z' && e.shiftKey) || (lower === 'y' && !e.shiftKey))) {
                e.preventDefault();
                c.onRedo?.();
                return;
            }
            if (meta && lower === 's') {
                e.preventDefault();
                c.onFlush?.();
                return;
            }
            if (meta && lower === 'k') {
                // Command palette — global, so it opens even from an input.
                e.preventDefault();
                c.onCommandPalette?.();
                return;
            }

            // Selection-scoped shortcuts — never while typing, never while the
            // canvas is hidden behind another view (the selection is kept but
            // the user cannot see it), never aimed at a dialog or a control.
            if (isTyping(e.target as HTMLElement | null)) return;
            if (!c.canvasVisible || isOutsideCanvasControl(e.target as Element | null)) return;
            // The selection acts only while its anchor is on the screen being
            // edited: switching screens leaves the selection alone.
            const anchorOnScreen = !!c.selectedNodeId
                && findNode(c.definition, c.selectedNodeId)?.screen?.id === c.screenId;

            // Clipboard (edit mode only; typing already excluded above).
            const selIds = c.selectedNodeIds instanceof Set ? c.selectedNodeIds : null;
            if (meta && lower === 'c' && !e.shiftKey) {
                if (c.mode !== 'edit' || !selIds || !selIds.size || !anchorOnScreen) return;
                e.preventDefault();
                const payload = serializeNodes(c.definition, selIds);
                // A section-only selection serialises to nothing: keep the earlier copy.
                if (payload.nodes.length) setClipboard(payload);
                return;
            }
            if (meta && lower === 'x' && !e.shiftKey) {
                if (c.mode !== 'edit' || !selIds || !selIds.size || !anchorOnScreen) return;
                e.preventDefault();
                const payload = serializeNodes(c.definition, selIds);
                if (!payload.nodes.length) return;
                setClipboard(payload);
                // Cut = copy + remove, as ONE history commit.
                let def = c.definition;
                for (const id of selIds) def = removeNode(def, id);
                if (def !== c.definition) c.onCommit?.(def);
                c.dispatch({ type: 'clear_selection' });
                return;
            }
            if (meta && lower === 'v' && !e.shiftKey) {
                if (c.mode !== 'edit' || !hasClipboard()) return;
                e.preventDefault();
                // Paste AFTER the anchor when it's a direct child of a section,
                // else append to the anchor's section, else the current screen's
                // first section (pasteNodes resolves the target).
                let target: PasteTarget = { screenId: c.screenId };
                if (c.selectedNodeId) {
                    const found = findNode(c.definition, c.selectedNodeId);
                    // ...but only when the anchor is on the screen being
                    // EDITED. Switching screens leaves the selection alone (the
                    // reducer's set_screen does not clear it), so pasting after
                    // a tab change landed the copy back on the screen you had
                    // left — off-screen, silently, with the canvas in front of
                    // you unchanged.
                    if (found && found.screen?.id === c.screenId) {
                        const sameSectionParent = found.parent.id === found.section.id;
                        target = {
                            sectionId: found.section.id,
                            index: sameSectionParent ? found.index + 1 : undefined,
                        };
                    }
                }
                const { def, newIds } = pasteNodes(c.definition, getClipboard(), target);
                if (newIds.length) {
                    c.onCommit?.(def);
                    c.dispatch({ type: 'select_many', ids: newIds });
                    c.dispatch({ type: 'set_recent_ids', ids: newIds });
                }
                return;
            }

            if (key === 'Escape') {
                if (c.selectedNodeId) c.dispatch({ type: 'select_node', nodeId: null });
                return;
            }
            if (!c.selectedNodeId || c.mode !== 'edit' || !anchorOnScreen) return;

            if (meta && lower === 'd') {
                e.preventDefault();
                // Same as the toolbar: the roots of the whole selection, then the copies selected.
                const roots = selectionRoots(c.definition, selIds && selIds.size ? [...selIds] : [c.selectedNodeId]);
                const { def, newIds } = duplicateNodes(c.definition, roots);
                if (!newIds.length) return;
                c.onCommit?.(def);
                c.dispatch({ type: 'select_many', ids: newIds });
                return;
            }
            if (key === 'Delete' || key === 'Backspace') {
                e.preventDefault();
                // The WHOLE selection goes, in one commit — the anchor is just
                // the inspector target, never the only thing that was picked.
                let def = c.definition;
                for (const id of (selIds && selIds.size ? selIds : [c.selectedNodeId])) def = removeNode(def, id);
                if (def !== c.definition) c.onCommit?.(def);
                return;
            }
            if (key === 'ArrowUp' || key === 'ArrowDown') {
                const found = findNode(c.definition, c.selectedNodeId);
                if (!found) return;
                e.preventDefault();
                const delta = key === 'ArrowUp' ? -1 : 1;
                if (e.altKey) {
                    // moveNode's index addresses the siblings AFTER the node
                    // is lifted out, so index±1 is exactly one visual step.
                    const next = moveNode(c.definition, c.selectedNodeId, {
                        toParentId: found.parent.id,
                        index: found.index + delta,
                    });
                    if (next !== c.definition) c.onCommit?.(next);
                } else {
                    const sibling = (found.parent.children || [])[found.index + delta];
                    if (sibling) c.dispatch({ type: 'select_node', nodeId: sibling.id });
                }
            }
        };

        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
}
