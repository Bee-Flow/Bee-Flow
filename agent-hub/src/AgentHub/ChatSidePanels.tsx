import type { Dispatch, SetStateAction } from 'react';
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
import ResizableSidePanel from './ResizableSidePanel';
import type { SideFileState } from './useSideFileState';
import type { ChatMessage } from '../hooks/useChatEngine/types';

interface IdRef { id?: string | null }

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
    /** A person's PDF or Office file beside the chat (direct chat only); full screen on a phone. */
    sideFile?: SideFileState | null;
    /** The chat's messages: the file panel reads a file's versions from them, and a restore adds one. */
    messages?: readonly unknown[];
    setMessages?: Dispatch<SetStateAction<ChatMessage[]>>;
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
    sideFile = null, messages = [], setMessages,
}: ChatSidePanelsProps) => {
        const conversationId = mode === 'agent'
            ? currentConversation?.id
            : currentDirectConversation?.id;
        // A file opened by "Edit" in Documents: closing it, with nothing said in the chat yet, goes back to Documents.
        const closeDocument = () => { closeDocumentPanel(); leaveToDocuments(messages); };
        const fileState = sideFile && { ...sideFile, close: () => { sideFile.close(); leaveToDocuments(messages); } };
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
                {mode === 'direct' && fileState?.file && !showNotebook && !showGammaPreview && !sidePanelWebpageId && !sidePanelDocumentId && (
                    isMobile ? (
                        <SideFilePanel state={fileState} messages={messages} conversationId={conversationId ?? null} fullScreen
                            onRestored={(m) => setMessages?.((prev) => [...prev, m as ChatMessage])} />
                    ) : (
                        <ResizableSidePanel className={documentWrapperClass} storageKey="fileViewerWidth" layer>
                            <SideFilePanel state={fileState} messages={messages} conversationId={conversationId ?? null}
                                onRestored={(m) => setMessages?.((prev) => [...prev, m as ChatMessage])} />
                        </ResizableSidePanel>
                    )
                )}
            </>
        );
};

export default ChatSidePanels;
