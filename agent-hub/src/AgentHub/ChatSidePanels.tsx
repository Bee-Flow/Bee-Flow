import { useEffect, useEffectEvent, useRef, type Dispatch, type SetStateAction } from 'react';
import { lazy } from '../utils/lazyWithReload';
import { logger } from '../utils/logger';
import type { HubUser } from './useAgentHubData';
import type { GammaPreview } from '../hooks/useChatEngine/sse/gammaPreview';
import type { PreviewSelection } from '../pages/webpages/preview/usePreviewToken';
import type { WebpageRow } from '../api/webpageEditorTypes';

const WorkspaceNotebook = lazy(() => import('../components/chat/WorkspaceNotebook'));
const GammaPreviewPanel = lazy(() => import('../components/chat/GammaPreviewPanel'));
const SideWebpagePanel = lazy(() => import('../components/webpages/SideWebpagePanel'));
const SideDocumentPanel = lazy(() => import('../components/documents/SideDocumentPanel'));
const SideFilePanel = lazy(() => import('../components/chat/sideFile/SideFilePanel'));
import { leaveToDocuments } from '../components/chat/documentsReturn';
import { hostSidePanel } from '../components/chat/sideFile/sideFileEvents';
import ResizableSidePanel from './ResizableSidePanel';
import type { SideFileState } from './useSideFileState';

interface IdRef { id?: string | null }

/** The sources list's width beside the chat until the person sets one. */
const SOURCES_WIDTH = 440;

interface ChatSidePanelsProps {
    mode: 'agent' | 'direct';
    isMobile: boolean;
    notebooksEnabled: boolean;
    notebookWrapperClass: string;
    /** The wrapper of a document beside the chat (wider on a laptop). */
    documentWrapperClass?: string;
    showNotebook: boolean;
    setShowNotebook: (show: boolean) => void;
    showGammaPreview: boolean;
    setShowGammaPreview: (show: boolean) => void;
    notebookContent: string;
    setNotebookContent: (content: string) => void;
    setNotebookSelection: (text: string) => void;
    saveNotebook: (content: SetStateAction<string>, notebookId?: string | null) => unknown;
    handleOpenInNotebook: (markdownContent: string, existingNotebookId?: string | null) => unknown;
    isLoading: boolean;
    selectedAgent: IdRef | null;
    sendMessage: (message: string, attachments: never[]) => void;
    user: HubUser | null;
    currentConversation: IdRef | null;
    currentDirectConversation: IdRef | null;
    notebookLinkedId: string | null;
    setNotebookLinkedId: (id: string | null) => void;
    gammaPreview: GammaPreview & { error?: string } | null;
    setGammaPreview: (preview: GammaPreview & { error?: string }) => void;
    sidePanelWebpageId: string | null;
    closeWebpagePanel: () => void;
    setSidePanelWebpage: (webpage: WebpageRow | null) => void;
    setSidePanelWebpageFiles: Dispatch<SetStateAction<{ html: string; css: string; js: string }>>;
    setAttachedWebpageSelection: (selection: PreviewSelection) => void;
    sidePanelReloadKey: number;
    onNavigate: (page: string) => void;
    sidePanelDocumentId: string | null;
    closeDocumentPanel: () => void;
    /**
     * A person's PDF or Office file beside the chat (direct chat only); full screen on a phone. The web sources of an
     * answer (and a photo opened from them) show in the same place in an agent's chat too: they need nothing of the
     * chat's files.
     */
    sideFile?: SideFileState | null;
    /** The chat's messages: the file panel reads a file's versions from them, and a restore adds one. */
    messages?: readonly unknown[];
    /** Adds one message to the chat on screen, leaving a turn still streaming in it alone. */
    appendMessage?: (message: Record<string, unknown>) => void;
}

/**
 * The web sources beside a chat (and a photo opened from them) and an Investigate run's activity belong to that chat:
 * another chat, or leaving the chat's page, closes them. A chat that only now gets its id (its first message) is the same chat and keeps them.
 */
function useSourcesOfThisChat(chatId: string | null, sideFile: SideFileState | null): void {
    const close = useEffectEvent(() => { if (sideFile?.file?.webSources || sideFile?.file?.research) sideFile.close(); });
    const last = useRef(chatId);
    useEffect(() => {
        const before = last.current;
        last.current = chatId;
        if (before && before !== chatId) close();
    }, [chatId]);
    useEffect(() => () => close(), []);
}

// Right-hand split column shared by the agent-chat and direct-chat layouts.
// The notebook / gamma-preview / webpage / document panels are mutually exclusive and
// render identically in both modes apart from which conversation id the
// notebook binds to (and the onAskAI debug log's mode tag). Moved verbatim
// from AgentHub.jsx's renderSidePanels.
const ChatSidePanels = ({
    mode, isMobile, notebooksEnabled, notebookWrapperClass, documentWrapperClass = notebookWrapperClass,
    showNotebook, setShowNotebook, showGammaPreview, setShowGammaPreview,
    notebookContent, setNotebookContent, setNotebookSelection,
    saveNotebook, handleOpenInNotebook,
    isLoading, selectedAgent, sendMessage, user,
    currentConversation, currentDirectConversation,
    notebookLinkedId, setNotebookLinkedId,
    gammaPreview, setGammaPreview,
    sidePanelWebpageId, closeWebpagePanel, setSidePanelWebpage,
    setSidePanelWebpageFiles, setAttachedWebpageSelection,
    sidePanelReloadKey, onNavigate,
    sidePanelDocumentId, closeDocumentPanel,
    sideFile = null, messages = [], appendMessage,
}: ChatSidePanelsProps) => {
        const conversationId = mode === 'agent'
            ? currentConversation?.id
            : currentDirectConversation?.id;
        // A file opened by "Edit" in Documents: closing it, with nothing said in the chat yet, goes back to Documents.
        const closeDocument = () => { closeDocumentPanel(); leaveToDocuments(messages); };
        const fileState = sideFile && { ...sideFile, close: () => { sideFile.close(); leaveToDocuments(messages); } };
        const shownFile = fileState?.file ?? null;
        // The sources (or an Investigate run's activity) as a list: a narrower column of their own, with its own remembered width.
        const sourcesList = (!!shownFile?.webSources || !!shownFile?.research) && !shownFile.picture;
        const fileHere = !!shownFile && (mode === 'direct' || !!shownFile.webSources);
        // While this is on screen, a card's "open beside the chat" has somewhere to go.
        useEffect(() => hostSidePanel(), []);
        useSourcesOfThisChat(conversationId ?? null, sideFile);
        return (
            <>
                {/* Notebook Pane — sibling split column at all viewport sizes
                    (mobile uses a separate full-screen layout, not handled here). */}
                {!isMobile && notebooksEnabled && showNotebook && !showGammaPreview && (
                    <div className={notebookWrapperClass}>
                        <WorkspaceNotebook
                            content={notebookContent}
                            onChange={setNotebookContent}
                            onSave={saveNotebook}
                            onClose={() => setShowNotebook(false)}
                            onSelectionChange={(text: string) => { setNotebookSelection(text); }}
                            onAskAI={(message: string) => {
                                if (mode === 'agent') {
                                    logger.debug('[Notebook AI] AgentHub.onAskAI -> sendMessage, isLoading=', isLoading, 'mode=agent', 'agent=', selectedAgent?.id);
                                } else {
                                    logger.debug('[Notebook AI] AgentHub.onAskAI -> sendMessage, isLoading=', isLoading, 'mode=direct');
                                }
                                sendMessage(message, []);
                            }}
                            onOpenInNotebook={notebooksEnabled ? handleOpenInNotebook : undefined}
                            user={user}
                            conversationId={conversationId}
                            existingNotebookId={notebookLinkedId}
                            onNotebookIdChange={setNotebookLinkedId}
                        />
                    </div>
                )}
                {!isMobile && showGammaPreview && (
                    <div className={notebookWrapperClass}>
                        <GammaPreviewPanel
                            preview={gammaPreview}
                            onClose={() => setShowGammaPreview(false)}
                            onUpdate={setGammaPreview}
                        />
                    </div>
                )}
                {!isMobile && sidePanelDocumentId && !showNotebook && !showGammaPreview && !sidePanelWebpageId && (
                    <ResizableSidePanel className={documentWrapperClass}>
                        <SideDocumentPanel
                            documentId={sidePanelDocumentId}
                            onClose={closeDocument}
                            onNavigate={onNavigate}
                            user={user}
                        />
                    </ResizableSidePanel>
                )}
                {!isMobile && sidePanelWebpageId && !showNotebook && !showGammaPreview && (
                    // The same column as a document: a webpage opened beside the chat looks and sizes the same.
                    <ResizableSidePanel className={documentWrapperClass}>
                        <SideWebpagePanel
                            webpageId={sidePanelWebpageId}
                            onClose={closeWebpagePanel}
                            user={user}
                            onLoaded={setSidePanelWebpage}
                            onFilesLoaded={(files: { html?: string; css?: string; js?: string } | null) => {
                                if (files) setSidePanelWebpageFiles({
                                    html: files.html || '',
                                    css: files.css || '',
                                    js: files.js || '',
                                });
                            }}
                            onSelectionAttach={(sel: PreviewSelection) => { if (sel?.text) setAttachedWebpageSelection(sel); }}
                            reloadKey={sidePanelReloadKey}
                            onNavigate={onNavigate}
                        />
                    </ResizableSidePanel>
                )}
                {fileState && fileHere && !showNotebook && !showGammaPreview && !sidePanelWebpageId && !sidePanelDocumentId && (
                    isMobile ? (
                        <SideFilePanel state={fileState} messages={messages} conversationId={conversationId ?? null} fullScreen
                            onRestored={appendMessage} />
                    ) : (
                        <ResizableSidePanel key={sourcesList ? 'sources' : 'file'} className={documentWrapperClass} layer
                            storageKey={sourcesList ? 'webSourcesWidth' : 'fileViewerWidth'} defaultWidth={sourcesList ? SOURCES_WIDTH : undefined}>
                            <SideFilePanel state={fileState} messages={messages} conversationId={conversationId ?? null}
                                onRestored={appendMessage} />
                        </ResizableSidePanel>
                    )
                )}
            </>
        );
};

export default ChatSidePanels;
