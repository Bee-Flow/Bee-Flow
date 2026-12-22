import { EyeOff, Globe, Menu, MessagesSquare, MoreVertical, Pencil, PenLine } from 'lucide-react';
import DocumentsHeaderButton from './DocumentsHeaderButton';
import EmptyChatState from './EmptyChatState';
import { useLeaveOnUnmount } from './useIncognitoSession';
import InputArea from '../components/chat/InputArea';
import MessageItem from '../components/chat/MessageItem';
import ProjectContextPill from '../components/chat/ProjectContextPill';
import SharedChatReadOnly, { isReadOnlySharedChat } from '../components/chat/SharedChatReadOnly';
import StoredFileScopeProvider from '../components/chat/StoredFileScopeProvider';
import IncognitoBanner from '../components/chat/incognito/IncognitoBanner';
import { INCOGNITO_FRAME_CLASS, incognitoModelTiers } from '../components/chat/incognito/incognitoChat';
import IncognitoToggle from '../components/chat/incognito/IncognitoToggle';
import WelcomeScreen from '../components/shell/WelcomeScreen';
import { PhoneSearchButton } from '../components/shell/phone/PhoneTopBar';
import { isImageAvatar, pickAgentAvatar, resolveAvatarSrc } from '../utils/agentAvatar';
import { lazy } from '../utils/lazyWithReload';
import { useTranslation } from '../hooks/useTranslation';
import type { UseCoworkComposerReturn } from '../components/cowork/useCoworkComposer';
import type { ChatSignalsState } from '../components/chat/chatSignals/useChatSignals';
import type { ChatMessage } from '../components/chat/MessageItem/messageTypes';
import type { RetryModelTiers } from '../components/chat/MessageItem/MessageActionsRow';
import type { ChatAttachment } from '../hooks/useChatEngine/historyAttachment';
import type { ProjectContextPillProject } from '../components/chat/ProjectContextPill';
import type { CoworkMode } from '../components/cowork/CoworkModeSwitch';
import type { AgentLike, HubUser, IdRef } from './useAgentHubData';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { setChatListAgent } from '../components/shell/sidebar/chatListFilter';
import type { FormReply } from '../hooks/useChatEngine';

const WebpagePickerPopover = lazy(() => import('../components/webpages/WebpagePickerPopover'));

// The agent-chat pane: header (avatar, agent menu, incognito switch, documents /
// webpage buttons) plus the chat pane and side panels. Moved verbatim from
// the `selectedAgent` branch of AgentHub.jsx's main ternary; all state stays
// in AgentHub and arrives via props.
interface AgentChatViewProps {
    isMobile: boolean;
    setSidebarOpen: (value: boolean) => void;
    selectedAgent: AgentLike;
    user: HubUser | null;
    onNavigate: (page: string) => void;
    favorites: string[];
    showAgentMenu?: boolean;
    setShowAgentMenu: Dispatch<SetStateAction<boolean>>;
    handleNewChat: () => void;
    handleToggleFavorite: (id: string) => void;
    handleUnpublishAgent: (agentId: string) => void;
    coworkMode: CoworkMode;
    setCoworkModeForAgent: (mode: CoworkMode, agentId?: string | null) => void;
    conversationStarted: boolean;
    notebooksEnabled?: boolean;
    inCoworkMode?: boolean;
    sidePanelDocumentId: string | null;
    openDocumentInSidePanel: (id: string) => void;
    closeDocumentPanel: () => void;
    canUseWebpagesSide?: boolean;
    webpageButtonRef?: { current: HTMLButtonElement | null };
    sidePanelWebpageId: string | null;
    closeWebpagePanel: () => void;
    webpagePickerOpen: boolean;
    setWebpagePickerOpen: Dispatch<SetStateAction<boolean>>;
    openWebpageInSidePanel: (id: string) => void;
    messagesContainerRef: { current: HTMLDivElement | null };
    messagesEndRef: { current: HTMLDivElement | null };
    shouldForceScrollRef: { current: boolean };
    messages: ChatMessage[];
    chatInput: string;
    setChatInput: Dispatch<SetStateAction<string>>;
    // The composer passes its parent-message ref as the third argument and false as the fourth (kept as in the JavaScript original).
    sendMessage(text: string, attachments: ChatAttachment[], isHidden?: boolean | { id: string }, historyOverride?: null | false): void;
    /** Sends the answers of an AI's ask_user card (useChatEngine.answerForm). */
    answerForm?: (reply: FormReply) => void;
    stopGenerating: () => void;
    isLoading?: boolean;
    activeSkillIds: string[];
    agentAttachedSkillIds: string[];
    handleToggleSkill: (id: string) => void;
    handleVoiceTurnComplete: (turn: { user?: { content?: string } | null; assistant?: { content?: string; tools?: unknown[] } | null }) => void;
    coworkComposer?: UseCoworkComposerReturn;
    currentConversation: IdRef | null;
    retryMessage: (idx: number, tierKey?: string) => void;
    editAndRegenerate: ((idx: number, text: string) => void) | null;
    modelTiers: RetryModelTiers;
    renderSidePanels: (mode: 'agent' | 'direct') => ReactNode;
    activeProject?: ProjectContextPillProject | null;
    onOpenActiveProject?: (project: { id: string }) => void;
    onLeaveActiveProject: () => void;
    chatSignals?: ChatSignalsState | null;
    /** Incognito chat (useIncognitoSession): nothing of it is stored. */
    incognito?: boolean;
    onIncognitoChange?: (on: boolean) => void;
    /** The view unmounted: an incognito chat ends here. */
    onLeaveIncognito?: () => void;
}


const AgentChatView = ({
    isMobile, setSidebarOpen, selectedAgent, user, onNavigate, favorites,
    showAgentMenu, setShowAgentMenu,
    handleNewChat, handleToggleFavorite, handleUnpublishAgent,
    coworkMode, setCoworkModeForAgent, conversationStarted,
    notebooksEnabled, inCoworkMode,
    sidePanelDocumentId, openDocumentInSidePanel, closeDocumentPanel,
    canUseWebpagesSide, webpageButtonRef, sidePanelWebpageId, closeWebpagePanel,
    webpagePickerOpen, setWebpagePickerOpen, openWebpageInSidePanel,
    messagesContainerRef, messagesEndRef, shouldForceScrollRef,
    messages, chatInput, setChatInput, sendMessage, stopGenerating, isLoading,
    activeSkillIds, agentAttachedSkillIds, handleToggleSkill,
    handleVoiceTurnComplete, coworkComposer,
    currentConversation, retryMessage, editAndRegenerate, answerForm, modelTiers,
    renderSidePanels,
    activeProject = null, onOpenActiveProject, onLeaveActiveProject,
    // useChatSignals() from useAgentHubData: the chat-signals notice for the
    // endpoint this chat posts to, and the person's own switch. Both composers
    // below get it, so the empty state and the conversation say the same.
    chatSignals = null,
    incognito = false, onIncognitoChange, onLeaveIncognito,
}: AgentChatViewProps) => {
    const { t } = useTranslation();
    useLeaveOnUnmount(onLeaveIncognito);
    // The empty state and the conversation render the same composer.
    const composerProps = {
        // sendMessage is (text, attachments, isHidden, ...): the composer's third
        // argument is the thread parent, which is not an isHidden flag.
        onSendMessage: (text: string, attachments: ChatAttachment[]) => {
            shouldForceScrollRef.current = true;
            sendMessage(text, attachments, false);
        },
        onStopGenerating: stopGenerating,
        isLoading,
        selectedAgent,
        agentIntegrations: selectedAgent?.config?.enabledIntegrations || null,
        isMobile,
        input: chatInput,
        setInput: setChatInput,
        user,
        activeSkillIds,
        agentAttachedSkillIds,
        onToggleSkill: handleToggleSkill,
        messages,
        onVoiceTurnComplete: handleVoiceTurnComplete,
        chatSignalsNotice: chatSignals?.notice ?? null,
        // The bases this agent answers from: the line under the box names the ones that log.
        kbNoticeIds: Array.isArray(selectedAgent?.config?.knowledge_base_ids) ? selectedAgent.config.knowledge_base_ids as string[] : null,
        onChatSignalsCounted: chatSignals?.setCounted ?? null,
        cowork: incognito ? undefined : coworkComposer,
        coworkMode,
        onCoworkModeChange: (mode: CoworkMode) => setCoworkModeForAgent(mode, selectedAgent?.id),
        incognito,
    };
    return (
                    <>
                        {/* New Inline Header for Agent */}
                        <div className={`relative h-12 shrink-0 flex items-center justify-between ${isMobile ? 'px-3' : 'px-4'} bg-[var(--bg-primary)]`}>
                            {/* min-w-0 keeps a long agent name truncated beside the buttons at the right. */}
                            <div className="flex items-center gap-2 min-w-0">
                                {isMobile && (
                                    <button
                                        onClick={() => setSidebarOpen(true)}
                                        aria-label={t('trust_ui.phone.open_menu', 'Open the menu')}
                                        className="p-1.5 rounded-lg hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)] transition-colors"
                                    >
                                        <Menu className="w-5 h-5" />
                                    </button>
                                )}
                                <div className="w-8 h-8 rounded-lg flex items-center justify-center text-sm overflow-hidden shrink-0">
                                    {(() => {
                                        const av = pickAgentAvatar(selectedAgent);
                                        return isImageAvatar(av) ? (
                                            <img src={resolveAvatarSrc(av)} alt="" className="w-full h-full object-cover" />
                                        ) : (
                                            <span className="font-bold text-[var(--text-primary)]">
                                                {av || selectedAgent.name?.[0]?.toUpperCase()}
                                            </span>
                                        );
                                    })()}
                                </div>
                                <h1 className="font-semibold text-[var(--text-primary)] text-sm min-w-0 truncate" title={selectedAgent.name}>{selectedAgent.name}</h1>
                                <div className="relative shrink-0">
                                    <button
                                        onClick={() => setShowAgentMenu(v => !v)}
                                        className="p-1 rounded-md hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                                    >
                                        <MoreVertical className="w-4 h-4" />
                                    </button>
                                    {showAgentMenu && (
                                        <>
                                            <div className="fixed inset-0 z-40" onClick={() => setShowAgentMenu(false)} />
                                            <div
                                                data-solid-popover
                                                className="absolute top-full left-0 mt-1 w-44 rounded-lg border shadow-xl overflow-hidden z-50 [background:var(--bg-primary)] [border-color:var(--border-subtle)]"
                                            >
                                                <button
                                                    onClick={() => { setShowAgentMenu(false); handleNewChat(); }}
                                                    className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--bg-secondary)] transition-colors text-left [color:var(--text-primary)]!"
                                                >
                                                    <PenLine className="w-4 h-4" />
                                                    {t('sidebar.new_chat', 'New chat')}
                                                </button>
                                                <button
                                                    onClick={() => { handleToggleFavorite(selectedAgent.id); setShowAgentMenu(false); }}
                                                    className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--bg-secondary)] transition-colors text-left [color:var(--text-primary)]!"
                                                >
                                                    {favorites.includes(selectedAgent.id) ? t('shell_nav.agent_unfavourite', 'Remove from favourite agents') : t('shell_nav.agent_favourite', 'Add to favourite agents')}
                                                </button>
                                                {/* Every chat with this agent: the sidebar's chat list, filtered on it (and opened if it was collapsed). */}
                                                <button
                                                    onClick={() => { setShowAgentMenu(false); setChatListAgent(selectedAgent.id); setSidebarOpen(true); }}
                                                    className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--bg-secondary)] transition-colors text-left [color:var(--text-primary)]!"
                                                    data-testid="agent-menu-past-chats"
                                                >
                                                    <MessagesSquare className="w-4 h-4" />
                                                    {t('shell.chats.with_agent', 'Chats with this agent')}
                                                </button>
                                                {(selectedAgent.owner_id === user?.id || user?.isAdmin || (user?.permissions || []).includes('all')) && (
                                                    <>
                                                        {!isMobile && (
                                                        <button
                                                            onClick={() => { setShowAgentMenu(false); onNavigate(`agentDesigner:${selectedAgent.id}`); }}
                                                            className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--bg-secondary)] transition-colors text-left [color:var(--text-primary)]!"
                                                        >
                                                            <Pencil className="w-4 h-4" />
                                                            {t('agent.edit_agent', 'Edit Agent')}
                                                        </button>
                                                        )}
                                                        <button
                                                            onClick={() => { handleUnpublishAgent(selectedAgent.id); setShowAgentMenu(false); }}
                                                            className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--bg-secondary)] transition-colors text-left [color:var(--error,#ef4444)]!"
                                                        >
                                                            <EyeOff className="w-4 h-4" />
                                                            {t('agent.chat_menu_unpublish_agent', 'Unpublish Agent')}
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>
                                {activeProject && (
                                    <ProjectContextPill
                                        project={activeProject}
                                        compact={isMobile}
                                        onOpen={() => onOpenActiveProject?.(activeProject)}
                                        onLeave={conversationStarted || currentConversation?.id ? undefined : () => onLeaveActiveProject?.()}
                                    />
                                )}
                            </div>
                            {/* Cowork is not a switch here any more: like a chat with Bee, the
                                composer's Tools menu has "Hand it to Cowork" (not offered in
                                incognito, which stores nothing). Incognito sits at the right,
                                where a chat with Bee has it. */}
                            <div className="flex items-center gap-2 relative shrink-0 whitespace-nowrap">
                                {isMobile && <PhoneSearchButton />}
                                {!isMobile && !inCoworkMode && !incognito && (
                                    <DocumentsHeaderButton
                                        sidePanelDocumentId={sidePanelDocumentId}
                                        openDocumentInSidePanel={openDocumentInSidePanel}
                                        closeDocumentPanel={closeDocumentPanel}
                                    />
                                )}
                                {!isMobile && canUseWebpagesSide && !inCoworkMode && !incognito && (
                                    <>
                                        <button
                                            ref={webpageButtonRef}
                                            onClick={() => {
                                                if (sidePanelWebpageId) closeWebpagePanel();
                                                else setWebpagePickerOpen(v => !v);
                                            }}
                                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors border text-xs font-medium ${sidePanelWebpageId ? 'bg-[var(--accent-primary)]/10 text-[var(--accent-primary)] border-[var(--accent-primary)]/30' : 'bg-[var(--bg-secondary)] hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'}`}
                                            title={sidePanelWebpageId ? t('chat.webpage_close_hint', 'Close the webpage') : t('chat.webpage_open_hint', 'Open a webpage')}
                                        >
                                            <Globe className="w-3.5 h-3.5" aria-hidden="true" /> {sidePanelWebpageId ? t('chat.documents_close', 'Close') : t('chat.webpage_button', 'Webpage')}
                                        </button>
                                        <WebpagePickerPopover
                                            anchorRef={webpageButtonRef}
                                            open={webpagePickerOpen && !sidePanelWebpageId}
                                            onClose={() => setWebpagePickerOpen(false)}
                                            onSelect={openWebpageInSidePanel}
                                        />
                                    </>
                                )}
                                {onIncognitoChange && (
                                    <IncognitoToggle on={incognito} onChange={onIncognitoChange} locked={conversationStarted} />
                                )}
                            </div>
                        </div>

                        {/* Split Panes if Workspace Enabled */}
                        <div className="flex-1 flex overflow-hidden">
                            {/* Chat Pane */}
                            <div className={`flex-1 flex flex-col min-w-0 [&:not(:last-child)]:border-r [border-color:var(--border-subtle)]! ${incognito ? INCOGNITO_FRAME_CLASS : ''}`} data-incognito={incognito || undefined}>
                                <div ref={messagesContainerRef} className={`flex-1 overflow-y-auto overflow-x-hidden ${isMobile ? 'p-2' : 'p-4'} custom-scrollbar`}>
                                    {incognito && <IncognitoBanner />}
                                    {messages.length === 0 ? (
                                        <EmptyChatState>
                                            <WelcomeScreen
                                                agent={selectedAgent}
                                                onSendMessage={(text) => { setChatInput(text); }}
                                                user={user}
                                                shieldApplies
                                                onNavigate={onNavigate}
                                            >
                                                <InputArea key={currentConversation?.id ?? selectedAgent.id} {...composerProps} />
                                            </WelcomeScreen>
                                        </EmptyChatState>
                                    ) : (
                                        <StoredFileScopeProvider conversation={currentConversation} type="agent">
                                        <div className="max-w-full px-6 mx-auto space-y-6 pb-4">
                                            {messages.filter(m => !m.parentId).map((msg, idx) => (
                                                <MessageItem
                                                    key={msg.id || idx}
                                                    idx={idx}
                                                    msg={msg}
                                                    selectedAgent={selectedAgent}
                                                    onCopy={(txt) => navigator.clipboard.writeText(String(txt))}
                                                    allMessages={messages}
                                                    conversationId={currentConversation?.id}
                                                    agentId={selectedAgent?.id}
                                                    chatSource="agent"
                                                    onRetry={retryMessage}
                                                    onContinue={() => sendMessage(t('chat_flow.continue_prompt', 'Please continue where you stopped.'), [])}
                                                    onEditMessage={editAndRegenerate}
                                                    modelTiers={(incognito ? incognitoModelTiers(modelTiers) : modelTiers) as RetryModelTiers}
                                                    incognito={incognito}
                                                    onAnswerForm={answerForm && !isReadOnlySharedChat(currentConversation) ? (reply) => { shouldForceScrollRef.current = true; answerForm(reply); } : null}
                                                    chatBusy={!!isLoading}
                                                />
                                            ))}
                                            <div ref={messagesEndRef} />
                                        </div>
                                        </StoredFileScopeProvider>
                                    )}
                                </div>


                                {/* A viewer reading a colleague's shared thread cannot post into it. */}
                                {messages.length > 0 && isReadOnlySharedChat(currentConversation) && <SharedChatReadOnly />}
                                {messages.length > 0 && !isReadOnlySharedChat(currentConversation) && (
                                    <div className="w-full flex flex-col shrink-0">
                                        <InputArea key={currentConversation?.id ?? selectedAgent.id} {...composerProps} />
                                    </div>
                                )}
                            </div>

                            {/* The side panels are workspaces stored with a conversation. */}
                            {!incognito && renderSidePanels('agent')}
                        </div>
                    </>
    );
};

export default AgentChatView;
