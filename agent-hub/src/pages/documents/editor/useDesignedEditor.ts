// The screen-level state of the designed-document editor: mode, panels,
// find, shortcuts, the conflict dialog, and what each keyboard shortcut does.
// The document itself is useDesignedDocument's; the frame's reports are
// useFrameState's.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FrameKey } from '../canvasBridge';
import type { CanvasHandle } from '../DocumentCanvas';
import type { People, StudioDocument } from '../documentQueries';
import type { Conflict } from '../useDocumentAutosave';
import type { EditorMode, SidePanel } from './DesignedToolbar';
import useDeckDraft from './useDeckDraft';
import useDesignedDocument, { type WorkspaceHandle } from './useDesignedDocument';
import useEditorShortcuts from './useEditorShortcuts';
import useFrameState from './useFrameState';
import type { WorkspaceTab } from './WorkspaceTabs';

export interface FindState { open: boolean; focus: number; result: { count: number; index: number } | null }

function initialMode(doc: StudioDocument): EditorMode {
    if (doc.editable === false) return 'viewing';
    // A presentation opens on its slides, straight into the outline when it has none yet.
    if (doc.docType === 'presentation') return String(doc.bodyHtml || '').trim() ? 'viewing' : 'editing';
    return 'editing';
}

/** Below Tailwind's `sm` (640px) the form and the picture do not fit side by side. */
function wideEnough(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return !window.matchMedia('(max-width: 639.98px)').matches;
}

/**
 * A document made from a template opens on its values, full screen: the sheet
 * itself shows {{placeholders}}, which is the template's text, not what the
 * document says. Beside a chat there is no room for the form next to it (the
 * chat has the form), on a phone there is no room for both, and a
 * presentation opens on its slides.
 */
function initialTab(doc: StudioDocument, fullScreen: boolean): WorkspaceTab | null {
    if (!fullScreen || !fillsIn(doc) || !wideEnough()) return null;
    return 'preview';
}

/**
 * A document made from a template, with fields: its person fills it in. The
 * template's own tools (fields, sections, design, assistant) are for whoever
 * makes templates, and wait behind "Edit template".
 */
function fillsIn(doc: StudioDocument): boolean {
    if (doc.kind !== 'document' || doc.docType === 'presentation') return false;
    // The GET's contract carries the inferred fields too; the stored one only those written down.
    const contract = doc.contract as { parameters?: unknown } | undefined;
    const stored = doc.settings?.contract as { parameters?: unknown } | undefined;
    const fields = contract?.parameters ?? stored?.parameters;
    return Array.isArray(fields) && fields.length > 0;
}

/** "Compare and choose" for a save that met somebody else's, and for a kept draft. */
function useConflicts(s: ReturnType<typeof useDesignedDocument>) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [draftCompare, setDraftCompare] = useState<Conflict | null>(null);
    const after = (fn: () => Promise<unknown>) => async () => {
        setBusy(true);
        try { await fn(); } catch (e) { s.setError(e); } finally { setBusy(false); }
    };
    return {
        open, setOpen, busy, draftCompare,
        resolve: (choices: Record<string, 'mine' | 'theirs'>) => after(async () => {
            if (await s.autosave.resolveConflict(choices)) { setOpen(false); s.setReloadKey((k) => k + 1); }
        })(),
        discardMine: after(async () => {
            await s.autosave.discardMine();
            setOpen(false);
            s.setReloadKey((k) => k + 1);
            s.setPanelEpoch((k) => k + 1);
        }),
        compareDraft: () => {
            if (!s.draft) return;
            setDraftCompare({
                currentVersionId: s.doc.versionId, mine: s.draft.html,
                parts: [{ kind: 'conflict', key: 'draft', label: s.doc.name, base: '', mine: s.draft.html, theirs: s.doc.bodyHtml }],
            });
        },
        saveDraftChoice: async (choices: Record<string, 'mine' | 'theirs'>) => {
            setDraftCompare(null);
            if (choices.draft === 'theirs') s.discardDraft();
            else await s.restoreDraft();
        },
        closeDraft: () => setDraftCompare(null),
    };
}

export default function useDesignedEditor({ initial, people, currentUserId, onRenamed, fullScreen = false }: {
    initial: StudioDocument; people: People; currentUserId: string | null; onRenamed?: (doc: StudioDocument) => void;
    /** The editor has the whole screen (the Studio page), not the panel beside a chat. */
    fullScreen?: boolean;
}) {
    const canvasRef = useRef<CanvasHandle | null>(null);
    const workspaceRef = useRef<WorkspaceHandle | null>(null);
    const s = useDesignedDocument({ initial, canvasRef, workspaceRef, onRenamed });
    const [mode, setMode] = useState<EditorMode>(() => initialMode(initial));
    const editing = mode === 'editing' && !s.readOnly;
    const frame = useFrameState({ doc: s.doc, editing, currentUserId, extraPeople: people });
    const deck = useDeckDraft(s.doc.id, canvasRef);
    const conflicts = useConflicts(s);
    const { tab, setTab, fillOnly, editTemplate } = useWorkspaceTab(initial, fullScreen);
    const [side, setSide] = useState<SidePanel>(null);
    const [find, setFind] = useState<FindState>({ open: false, focus: 0, result: null });
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const [slideCount, setSlideCount] = useState(0);
    const canComment = !!s.doc.projectId;

    const openFind = () => setFind((f) => ({ ...f, open: true, focus: f.focus + 1 }));
    const closeFind = () => setFind((f) => ({ ...f, open: false, result: null }));
    const actions: Record<FrameKey, () => void> = {
        save: () => { s.flushEditor().catch(() => undefined); },
        find: () => { if (!s.isDeck) openFind(); },
        history: () => setSide((v) => (v === 'history' ? null : 'history')),
        comment: () => { if (canComment) setSide('comments'); },
        help: () => setShortcutsOpen(true),
        escape: () => { if (find.open) closeFind(); else if (editing && !s.isDeck) setMode('viewing'); },
    };
    const onKey = (key: FrameKey) => actions[key]?.();
    useEditorShortcuts(onKey);

    const onFind = useCallback((query: string, step: number) => canvasRef.current?.find(query, step), []);
    const onRestored = (current: unknown) => {
        if (!current || typeof current !== 'object') return;
        s.autosave.replaceWith(current as StudioDocument);
        s.setReloadKey((k) => k + 1);
        s.setPanelEpoch((k) => k + 1);
    };
    const guarded = (fn: () => Promise<unknown>) => () => { fn().catch((e) => s.setError(e)); };
    useDeckSettles(s.reloadKey, deck.settled);
    const leaving = useLeaveGuard(async (kind) => {
        await workspaceRef.current?.flush?.();
        // Another tab of the panel keeps the frame open: only leaving saves the text too.
        if (kind === 'leave') await s.flushEditor();
    }, s.describeError);

    return {
        s, canvasRef, workspaceRef, mode, setMode, editing, frame, deck, conflicts, tab, setTab, side, setSide,
        find, setFind, openFind, closeFind, onFind, shortcutsOpen, setShortcutsOpen, slideCount, setSlideCount,
        canComment, onKey, onRestored, guarded, leaving, fillOnly, editTemplate,
    };
}

/**
 * The open tool, and whether the row offers only the form: until the person
 * asks for the template's tools, "Edit template", which opens the first of them.
 */
function useWorkspaceTab(initial: StudioDocument, fullScreen: boolean) {
    const [tab, setTab] = useState<WorkspaceTab | null>(() => initialTab(initial, fullScreen));
    const [fillOnly, setFillOnly] = useState(() => fillsIn(initial));
    return { tab, setTab, fillOnly, editTemplate: () => { setFillOnly(false); setTab('parameters'); } };
}

/** Every time the frame shows the stored state again, a deck's unsaved preview draft is over. */
function useDeckSettles(reloadKey: number, settled: () => void) {
    const seen = useRef(reloadKey);
    useEffect(() => {
        if (seen.current === reloadKey) return;
        seen.current = reloadKey;
        settled();
    }, [reloadKey, settled]);
}

export interface PendingLeave { reason: string; kind: 'leave' | 'switch'; go: () => void }

/**
 * Leave, switch a tab or open in Studio after saving what is typed. When the
 * save fails the person is asked, never stuck: leave without saving (the
 * unsaved text stays in this browser tab, offered back on reopening), or stay.
 */
function useLeaveGuard(save: (kind: PendingLeave['kind']) => Promise<void>, describe: (e: unknown) => string) {
    const [pending, setPending] = useState<PendingLeave | null>(null);
    const attempt = (go: () => void, kind: PendingLeave['kind'] = 'leave') => async () => {
        try { await save(kind); } catch (e) { setPending({ reason: describe(e), kind, go }); return; }
        go();
    };
    return {
        pending, attempt,
        leaveAnyway: () => { const p = pending; setPending(null); p?.go(); },
        stay: () => setPending(null),
    };
}

export type DesignedEditorState = ReturnType<typeof useDesignedEditor>;
