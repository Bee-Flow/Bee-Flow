import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { GammaPreview } from '../hooks/useChatEngine/sse/gammaPreview';
import type { PreviewSelection } from '../pages/webpages/preview/usePreviewToken';
import type { WebpageRow } from '../api/webpageEditorTypes';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import useSideFileState from './useSideFileState';
import { onDocumentHandoff } from '@/components/chat/documentHandoff';
import useDocumentInAddress from './useDocumentInAddress';

// Side-panel state for the chat workspace: the notebook pane, the Gamma
// preview, the webpage side panel and the document side panel (all mutually
// exclusive), plus the webpage picker popover. Moved verbatim out of AgentHub.jsx — the state still lives
// in AgentHub's fiber because this hook is called from the exact position the
// inline useState/useRef calls used to occupy.
const useSidePanelState = () => {
    const [notebookContent, setNotebookContent] = useState('');
    const [notebookSelection, setNotebookSelection] = useState('');
    const [showNotebook, setShowNotebook] = useState(false);
    const [notebookLinkedId, setNotebookLinkedId] = useState<string | null>(null);
    const [showGammaPreview, setShowGammaPreview] = useState(false);
    const [gammaPreview, setGammaPreview] = useState<(GammaPreview & { error?: string }) | null>(null);
    // Webpage side panel — mutually exclusive with the notebook / gamma slot.
    // Holds the id of the webpage currently displayed (null = panel closed).
    const [sidePanelWebpageId, setSidePanelWebpageId] = useState<string | null>(null);
    // Metadata for the open webpage (resolved once the panel loads it). Used
    // to surface { id, name } to the chat backend so the AI knows what the
    // user is looking at. Server reads sidePanelWebpageId and pulls fresh
    // html/css/js itself — we don't ship the bytes on every chat turn.
    const [sidePanelWebpage, setSidePanelWebpage] = useState<WebpageRow | null>(null);
    // Mirror the latest html/css/js of the open webpage. We ship these with
    // every webpage-chat turn so the AI sees the user's current page, and
    // update them locally whenever it edits via webpage_doc_update SSE.
    const [sidePanelWebpageFiles, setSidePanelWebpageFiles] = useState({ html: '', css: '', js: '' });
    // Selection captured from the iframe selection bridge — shown as a chip
    // above the chat input and shipped as `webpageSelection` on next send.
    const [attachedWebpageSelection, setAttachedWebpageSelection] = useState<PreviewSelection | null>(null);
    // Bumped to force SideWebpagePanel to re-fetch after AI edits land —
    // simpler than threading mutable state through the preview.
    const [sidePanelReloadKey, setSidePanelReloadKey] = useState(0);
    // Document side panel — the fourth occupant of the same slot. Holds the id
    // of the document on screen (null = closed). Unlike the webpage panel it
    // carries no file mirror: a document is not shipped with the chat turn, and
    // the AI reaches it through document_read instead.
    const [sidePanelDocumentId, setSidePanelDocumentId] = useState<string | null>(null);
    const [webpagePickerOpen, setWebpagePickerOpen] = useState(false);
    const webpageButtonRef = useRef<HTMLButtonElement | null>(null);
    const webpageButtonRefDirect = useRef<HTMLButtonElement | null>(null);
    // The file panel (a person's PDF or Office file, with selection): the fifth occupant of the slot.
    const { close: closeFile, ...sideFileRest } = useSideFileState(useCallback(() => {
        setShowNotebook(false);
        setShowGammaPreview(false);
        setSidePanelWebpageId(null);
        setSidePanelDocumentId(null);
        setWebpagePickerOpen(false);
    }, []));

    const toggleNotebookPanel = useCallback(() => {
        setShowNotebook(prev => {
            const next = !prev;
            if (next) {
                setShowGammaPreview(false);
                setSidePanelWebpageId(null);
                setSidePanelDocumentId(null);
                closeFile();
            }
            return next;
        });
    }, [closeFile]);

    const closeSidePreview = useCallback(() => {
        setShowNotebook(false);
        setShowGammaPreview(false);
        setSidePanelWebpageId(null);
        setSidePanelDocumentId(null);
        closeFile();
    }, [closeFile]);

    const openWebpageInSidePanel = useCallback((id: string | null | undefined) => {
        if (!id) return;
        setSidePanelWebpageId(prev => {
            // Drop stale metadata when switching to a different webpage so the
            // chat payload doesn't carry the previous page's name briefly.
            if (prev !== id) setSidePanelWebpage(null);
            return id;
        });
        setShowNotebook(false);
        setShowGammaPreview(false);
        setSidePanelDocumentId(null);
        setWebpagePickerOpen(false);
        closeFile();
    }, [closeFile]);

    const closeWebpagePanel = useCallback(() => {
        setSidePanelWebpageId(null);
        setSidePanelWebpage(null);
        setSidePanelWebpageFiles({ html: '', css: '', js: '' });
        setAttachedWebpageSelection(null);
    }, []);

    const openDocumentInSidePanel = useCallback((id: string | null | undefined) => {
        if (!id) return;
        setSidePanelDocumentId(id);
        setShowNotebook(false);
        setShowGammaPreview(false);
        setSidePanelWebpageId(null);
        setWebpagePickerOpen(false);
        closeFile();
    }, [closeFile]);

    const closeDocumentPanel = useCallback(() => setSidePanelDocumentId(null), []);

    const clearWebpageSelection = useCallback(() => setAttachedWebpageSelection(null), []);

    useSideOpenEvents(openWebpageInSidePanel, openDocumentInSidePanel, sidePanelDocumentId);

    return {
        notebookContent, setNotebookContent,
        notebookSelection, setNotebookSelection,
        showNotebook, setShowNotebook,
        notebookLinkedId, setNotebookLinkedId,
        showGammaPreview, setShowGammaPreview,
        gammaPreview, setGammaPreview,
        sidePanelWebpageId, setSidePanelWebpageId,
        sidePanelWebpage, setSidePanelWebpage,
        sidePanelWebpageFiles, setSidePanelWebpageFiles,
        attachedWebpageSelection, setAttachedWebpageSelection,
        sidePanelReloadKey, setSidePanelReloadKey,
        sidePanelDocumentId, setSidePanelDocumentId,
        webpagePickerOpen, setWebpagePickerOpen,
        webpageButtonRef, webpageButtonRefDirect,
        toggleNotebookPanel, closeSidePreview,
        openWebpageInSidePanel, closeWebpagePanel, clearWebpageSelection,
        openDocumentInSidePanel, closeDocumentPanel,
        sideFile: { ...sideFileRest, close: closeFile },
    };
};

export default useSidePanelState;

/** A chat message or another page asks for a webpage or a document beside the chat. */
function useSideOpenEvents(openWebpage: (id: string) => void, openDocument: (id: string) => void, documentId: string | null): void {
    // The open document is in the address too: a reload or a pasted link opens it again.
    useDocumentInAddress(documentId, openDocument);
    // WebpageLinkCard in a chat message dispatches this event so we can host
    // the webpage in the side slot without losing chat context. Listener
    // calls preventDefault() to claim it — the card falls back to navigation
    // when no listener (e.g. message rendered outside the chat shell).
    useEffect(() => {
        const onOpenSide = (e: CustomEvent<{ id?: string } | null>) => {
            const id = e?.detail?.id;
            if (!id) return;
            e.preventDefault();
            openWebpage(id);
        };

        // Same contract for DocumentLinkCard: claim the event with preventDefault
        // so the card knows the chat shell handled it, and falls back to plain
        // navigation when a message is rendered outside the shell.
        //
        // ...EXCEPT on a phone, where ChatSidePanels renders no side panel (only
        // the file viewer, full screen). Claiming the event on a narrow viewport
        // would set an id that nothing displays, and the tap would look like a
        // dead link. Declining to claim it hands the click back to the card, which
        // navigates to the full-screen Studio view — the only place a document
        // fits on a phone anyway. The breakpoint is useViewport's own MOBILE_QUERY,
        // read at click time rather than subscribed to: what matters is the width
        // when somebody taps, not a re-render.
        const onOpenDocSide = (e: CustomEvent<{ id?: string } | null>) => {
            const id = e?.detail?.id;
            if (!id) return;
            const noRoomForAPanel = typeof window !== 'undefined'
                && typeof window.matchMedia === 'function'
                && window.matchMedia('(max-width: 767px)').matches;
            if (noRoomForAPanel) return;
            e.preventDefault();
            openDocument(id);
        };
        window.addEventListener('beeflow:open-webpage-side', onOpenSide as EventListener);
        window.addEventListener('beeflow:open-document-side', onOpenDocSide as EventListener);
        return () => {
            window.removeEventListener('beeflow:open-webpage-side', onOpenSide as EventListener);
            window.removeEventListener('beeflow:open-document-side', onOpenDocSide as EventListener);
        };
    }, [openWebpage, openDocument]);
    useHandedDocument(openDocument);
}

/**
 * "Edit" on a document in Documents: the new chat opens with it beside it. The handoff switches to a new chat in the
 * same render it arrives in; the document opens in the render after that switch, so the rule that closes the previous
 * chat's document (useCloseDocumentOnChatSwitch) does not take it for that chat's document.
 */
function useHandedDocument(open: (id: string) => void): void {
    const [handed, setHanded] = useState<{ id: string } | null>(null);
    useEffect(() => onDocumentHandoff((id) => setHanded({ id })), []);
    const openHanded = useEffectEvent((id: string) => open(id));
    useEffect(() => { if (handed) openHanded(handed.id); }, [handed]);
}

/**
 * The document beside the chat belongs to the chat it was opened in: opening another chat from the history, or a new
 * one, closes it (it stayed, beside a chat that had nothing to do with it). A chat that only now gets its id (the
 * first message of a new chat) is the same chat and keeps it. Runs in the component that owns the panel's state.
 */
export function useCloseDocumentOnChatSwitch(chatId: string | null, open: boolean, close: () => void): void {
    useAdjustOnChange([chatId], ([before]) => { if (before && open) close(); });
}
