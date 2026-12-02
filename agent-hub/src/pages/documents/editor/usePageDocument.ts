// The state of an open page: live together (useCollab, when the page is filed
// in a project and live editing is on) or saved by revision (a page of one's
// own, or live editing switched off), plus rename, print, download and the
// assistant's edits. PageEditor.tsx is the screen around it.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CollabHandle } from '@/editor/collab/useCollab';
import useCollab from '@/editor/collab/useCollab';
import useTranslation from '@/hooks/useTranslation';
import { projectErrorText } from '@/components/projects/workspace/projectErrorText';
import { downloadDocx, downloadPdf, fetchRendered, getDocument } from '../documentsApi';
import type { StudioDocument } from '../documentQueries';
import useDocumentAutosave from '../useDocumentAutosave';
import usePageRecovery from './usePageRecovery';
import { closePrintTab, openPrintTab, showInPrintTab } from './printTab';
import { errorMessage } from '@/utils/caughtError';
import { fitImage } from './fitImage';
import { firstLineTitle, isUntitled } from './pageTitle';

// A page embeds its pictures (the PDF renderer fetches nothing), so each is
// kept small (fitImage.ts scales a larger one down until it fits); the whole
// page has the store's 512 KB cap. The same cap holds
// live together: there a picture reaches the server inside ONE co-editing
// update as base64 (300 KB is about 410 KB), and the server takes a single
// update of up to 576 KB (core/collab/limits maxUpdateBytes), sized for it.
const MAX_IMAGE_BYTES = 300 * 1024;

export interface PageEditorHandle {
    setContent?: (html: string) => void;
    /** New content as ONE undoable step, keeping caret and scroll (an assistant edit, a restore). */
    replaceDocument?: (html: string) => void;
}

/** Show stored content without losing the way back: Ctrl+Z undoes an assistant edit or a restore. */
function showInEditor(handle: PageEditorHandle | null | undefined, html: string) {
    if (handle?.replaceDocument) handle.replaceDocument(html);
    else handle?.setContent?.(html);
}

export interface PageDocumentOptions {
    initial: StudioDocument;
    currentUser: { id: string; name?: string } | null;
    editorRef: React.RefObject<PageEditorHandle | null>;
    onRenamed?: (doc: StudioDocument) => void;
}

/** Live when a session exists and has not said this page is not co-edited. */
function isLive(handle: CollabHandle | null): handle is CollabHandle {
    return !!handle && handle.status !== 'disabled';
}

/** What the page offers back (usePageRecovery.ts); a draft only while it is saved by revision. */
function recoveryActions(recovery: ReturnType<typeof usePageRecovery>, live: boolean, autosave: ReturnType<typeof useDocumentAutosave>, showSaved: () => void) {
    return {
        keptLive: recovery.keptLive,
        dismissKeptLive: recovery.dismissKeptLive,
        draft: live ? null : recovery.draft,
        /** The kept draft back into the page, merged like a late save, then shown. */
        restoreDraft: async () => {
            const d = recovery.takeDraft();
            if (!d) return;
            // Not saved (a conflict to choose from, an error): the notice says so, the editor stays.
            try { await autosave.restoreDraft(d); } catch { return; }
            showSaved();
        },
        discardDraft: () => { autosave.dropDraft(); recovery.forgetDraft(); },
    };
}

/** A restore landed: a live page follows by itself; a stored one is replaced here. */
function restoredHandler(live: boolean, autosave: ReturnType<typeof useDocumentAutosave>, editorRef: React.RefObject<PageEditorHandle | null>) {
    return (current: unknown) => {
        if (live || !current || typeof current !== 'object') return;
        const next = current as StudioDocument;
        autosave.replaceWith(next);
        showInEditor(editorRef.current, next.bodyHtml);
    };
}

/** Rename the page: on the newest revision, in the save queue. Answers whether it went through; `quiet` says nothing when not. */
function useRename({ autosave, docRef, onRenamed, onError }: {
    autosave: ReturnType<typeof useDocumentAutosave>; docRef: React.RefObject<StudioDocument | null>;
    onRenamed?: (doc: StudioDocument) => void; onError: (e: unknown) => void;
}) {
    return useCallback(async (name: string, quiet = false): Promise<boolean> => {
        const trimmed = name.trim();
        if (!trimmed || trimmed === docRef.current?.name) return true;
        try {
            const renamed = await autosave.rename(trimmed);
            onRenamed?.(renamed);
            return true;
        } catch (e) {
            if (!quiet) onError(e);
            return false;
        }
    }, [autosave, docRef, onRenamed, onError]);
}

/** A page still called "Untitled page" is named after its first line once that line is done (pageTitle.ts), once; a try that failed is made again with a later save. */
function useNameAfterFirstLine(docRef: React.RefObject<StudioDocument | null>, rename: (name: string, quiet: boolean) => Promise<boolean>) {
    const { t } = useTranslation();
    const asked = useRef(false);
    return useCallback((html: string) => {
        if (asked.current || !isUntitled(docRef.current?.name, t('documents.untitled_page', 'Untitled page'))) return;
        const title = firstLineTitle(html);
        if (!title) return;
        asked.current = true;
        void rename(title, true).then((named) => { if (!named) asked.current = false; });
    }, [docRef, rename, t]);
}

/** The editor's own save pause (mountEditorView.ts): naming waits as long as a save would. */
const NAME_PAUSE_MS = 2000;

/**
 * Live together the editor skips its debounced save (BeeEditor.tsx), so the
 * page is named from the editor's change report instead: this person's own
 * typing only (a colleague's client names it from theirs), after the same pause.
 */
function useNameWhileLive(live: boolean, readOnly: boolean, nameAfterFirstLine: (html: string) => void) {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
    return useCallback((html: string, meta?: { remote?: boolean }) => {
        if (!live || readOnly || meta?.remote) return;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => { timer.current = null; nameAfterFirstLine(html); }, NAME_PAUSE_MS);
    }, [live, readOnly, nameAfterFirstLine]);
}

export default function usePageDocument({ initial, currentUser, editorRef, onRenamed }: PageDocumentOptions) {
    const { t } = useTranslation();
    const docRef = useRef<StudioDocument | null>(initial);
    const [doc, setDoc] = useState(initial);
    const [error, setError] = useState<string | null>(null);
    const [mergedUnseen, setMergedUnseen] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [readOnly, setReadOnly] = useState(initial.editable === false);
    const apply = useCallback((next: StudioDocument) => { docRef.current = next; setDoc(next); }, []);
    const errorText = useCallback((e: unknown) => (typeof e === 'string' ? e : projectErrorText(t, e) || errorMessage(e) || ''), [t]);

    const collab = useCollab({
        projectId: initial.projectId || null, kind: 'document', resourceId: initial.id,
        enabled: !!initial.projectId && !!currentUser, user: currentUser,
    });
    const live = isLive(collab);
    const recovery = usePageRecovery({ documentId: initial.id, collab });

    const autosave = useDocumentAutosave({
        documentId: initial.id, docRef, onSaved: apply,
        // Never swapped under the caret: the next save merges again, and the
        // person can choose to see the combined text.
        onMerged: async () => { setMergedUnseen(true); return false; },
        onReadOnly: () => { setReadOnly(true); apply({ ...docRef.current!, editable: false }); },
        // Somebody opened the page live meanwhile (usePageRecovery.ts).
        onLive: recovery.onLive,
    });

    const rename = useRename({ autosave, docRef, onRenamed, onError: (e) => setError(errorText(e)) });
    const nameAfterFirstLine = useNameAfterFirstLine(docRef, rename);

    /** The editor's debounced save, in the revision mode; in both modes a new page is named after its first line. */
    const onSave = useCallback((html: string) => {
        if (readOnly) return;
        nameAfterFirstLine(html);
        if (live) return;
        autosave.markDirty(html);
        autosave.flush().catch(() => undefined);
    }, [live, readOnly, autosave, nameAfterFirstLine]);
    const onChange = useNameWhileLive(live, readOnly, nameAfterFirstLine);

    /** The newest stored state into the editor (revision mode only: live pages follow by themselves). */
    const showLatest = useCallback(async () => {
        await autosave.flush().catch(() => undefined);
        const latest = await getDocument(initial.id) as StudioDocument;
        autosave.replaceWith({ ...docRef.current, ...latest });
        showInEditor(editorRef.current, latest.bodyHtml);
        setMergedUnseen(false);
    }, [autosave, initial.id, editorRef]);

    const render = useCallback(async (how: 'print' | 'pdf' | 'docx') => {
        // Opened in the click, before anything is awaited: see printTab.ts.
        const tab = how === 'print' ? openPrintTab() : null;
        setDownloading(true); setError(null);
        try {
            if (!live) await autosave.flush();
            // No tab (the browser blocked it): the PDF is downloaded instead, to print from there.
            if (how === 'docx') { await downloadDocx(initial.id, docRef.current?.name); return; }
            if (how === 'pdf' || !tab) { await downloadPdf(initial.id, docRef.current?.name, null); return; }
            const { blob } = await fetchRendered(initial.id, null, 'pdf');
            showInPrintTab(tab, blob);
        } catch (e) {
            closePrintTab(tab);
            setError(errorText(e) || (how === 'docx' ? t('documents_editor.download.word_failed', 'Could not make the Word file.') : t('documents.pdf_failed', 'Could not render the PDF.')));
        } finally { setDownloading(false); }
    }, [live, autosave, initial.id, errorText, t]);

    // The chat edited this page: a live page already shows it; otherwise
    // save what was typed (merged with the edit) and show the result.
    useEffect(() => {
        const onUpdate = (e: Event) => {
            if ((e as CustomEvent).detail?.documentId !== initial.id || live) return;
            showLatest().catch((err) => setError(errorText(err)));
        };
        window.addEventListener('beeflow:document-updated', onUpdate);
        return () => window.removeEventListener('beeflow:document-updated', onUpdate);
    }, [initial.id, live, showLatest, errorText]);

    const collabError = collab?.status === 'error';
    return {
        /** The page's image uploader: the picture is carried in the page, with one cap however it is saved. */
        uploadImage: (file: File) => fitImage(file, MAX_IMAGE_BYTES),
        doc, docRef, collab, live, readOnly: readOnly || collabError || collab?.status === 'readonly' || !!recovery.reloadError,
        autosave, onSave, onChange, rename: async (name: string) => { await rename(name); }, showLatest, downloading,
        print: () => render('print'), download: (format: 'pdf' | 'docx') => render(format),
        error: error || recovery.reloadError || (autosave.error ? errorText(autosave.error) : null),
        clearError: () => { setError(null); autosave.clearError(); },
        mergedUnseen, dismissMerged: () => setMergedUnseen(false),
        ...recoveryActions(recovery, live, autosave, () => { if (docRef.current) showInEditor(editorRef.current, docRef.current.bodyHtml); }),
        onRestored: restoredHandler(live, autosave, editorRef),
    };
}
