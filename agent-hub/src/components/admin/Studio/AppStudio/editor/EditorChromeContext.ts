import { createContext, useContext } from 'react';
import type { EditorChrome } from '../chat/builderPaneModel';

/** The shell's handles: the chat pane's set, plus the app the editor is open on. */
export interface EditorChromeValue extends EditorChrome {
    appId?: string | null;
    hasAssistant?: boolean;
    assistantVisible?: boolean;
    openTables?: (() => void) | null;
    openPreview?: () => void;
    registerOpenPreview?: (open: () => void) => () => void;
    openTests?: () => void;
    registerOpenTests?: (open: () => void) => () => void;
}

/**
 * App Studio editor — the shell's editing handles for the AI chat pane.
 *
 * AppEditorShell provides { commitTurn, markSaved, flush, appId, undoTurn }:
 *   commitTurn(finalDefinition) — record ONE history entry for a whole AI
 *       turn (pre-turn snapshot → final draft), so Cmd+Z undoes the turn
 *       atomically. The shell captures the pre-turn snapshot itself when
 *       streamLock flips on.
 *   markSaved(definition, version) — adopt a server-persisted definition in
 *       the autosave baseline WITHOUT re-saving it (the builder route already
 *       persisted every draft).
 *   flush() — force any pending autosave to persist NOW and resolve once the
 *       latest definition has landed. BuilderChatPane awaits this BEFORE it
 *       locks the stream: locking pauses autosave (cancelling the debounce),
 *       and the builder reads the definition from the DB, so an unsaved local
 *       edit would otherwise be invisible to the AI and then overwritten.
 *   adoptServerDefinition(definition, version) — adopt a definition the server
 *       rewrote while saving another part of the app (a data model save), as
 *       the saved state; refused (false) while this tab has unsaved edits, whose
 *       save then meets the newer version and opens the conflict dialog.
 *   undoTurn() — the shell's history.undo. A whole AI turn is committed as ONE
 *       history entry, so the chat pane's "Undo turn" affordance reverts the
 *       last turn with a single undo.
 *   publishBuildCue(cue) — the chat pane hands the shell what the AI build is
 *       doing (running, last call, checklist, engine, the card being typed);
 *       the shell provides it to the canvas through BuildCueContext, so the
 *       banner, ghost cell and camera can draw the film. Null when idle.
 *   focusAiChat() — open the (possibly collapsed) chat pane and focus its
 *       composer. The pane collapse lives in the shell, so anything that wants
 *       to "ask the AI" (⌘K) must go through here — focusing a composer inside
 *       a display:none pane is a silent no-op.
 *
 * Kept in its own module so BuilderChatPane can consume it without importing
 * the (heavy) shell. Returns null outside the shell — callers must guard.
 */
export const EditorChromeContext = createContext<EditorChromeValue | null>(null);

export function useEditorChrome(): EditorChromeValue | null {
    return useContext(EditorChromeContext);
}
