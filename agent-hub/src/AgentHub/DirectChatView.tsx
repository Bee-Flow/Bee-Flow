import { Menu, X } from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import DocumentPickerPopover from './DocumentPickerPopover';
import EmptyChatState from './EmptyChatState';
import DocumentAskHome from '@/pages/documents/DocumentAskHome';
import { useLeaveOnUnmount } from './useIncognitoSession';
import ChatHome, { type StarterChipId } from '../components/chat/home/ChatHome';
import ContinueSection from '../components/chat/home/ContinueSection';
import InputArea from '../components/chat/InputArea';
import MessageItem from '../components/chat/MessageItem';
import ChatTitleHome, { type ChatHomeActions, type ChatHomeSource } from '../components/chat/ChatTitleHome';
import ProjectContextPill from '../components/chat/ProjectContextPill';
import SharedChatReadOnly, { isReadOnlySharedChat } from '../components/chat/SharedChatReadOnly';
import { deriveChatSources, lostSourceNotices } from '../components/chat/sources/chatSources';
import SourceLostNotice from '../components/chat/sources/SourceLostNotice';
import SourcesDrawer from '../components/chat/sources/SourcesDrawer';
import { projectSourceOf, UseProjectDialog } from '../components/chat/sources/UseProject';
import IncognitoBanner from '../components/chat/incognito/IncognitoBanner';
import { INCOGNITO_FRAME_CLASS, incognitoModelTiers } from '../components/chat/incognito/incognitoChat';
import IncognitoToggle from '../components/chat/incognito/IncognitoToggle';
import { lazy } from '../utils/lazyWithReload';
import { useTranslation } from '../hooks/useTranslation';
import type { UseCoworkComposerReturn } from '../components/cowork/useCoworkComposer';
import type { ProjectContextPillProject } from '../components/chat/ProjectContextPill';
import type { Project } from '../api/queries/projects';
import type { ChatSignalsState } from '../components/chat/chatSignals/useChatSignals';
import type { CoworkMode } from '../components/cowork/CoworkModeSwitch';
import type { ChatMessage } from '../components/chat/MessageItem/messageTypes';
import type { RetryModelTiers } from '../components/chat/MessageItem/MessageActionsRow';
import type { SkillSummary } from '../hooks/useChatEngine/types';
import type { ChatAttachment } from '../hooks/useChatEngine/historyAttachment';
import type { PreviewSelection } from '../pages/webpages/preview/usePreviewToken';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { HubUser, IdRef } from './useAgentHubData';
import { PhoneSearchButton } from '../components/shell/phone/PhoneTopBar';
import type { FeedbackAgent } from '../components/chat/MessageItem/useMessageActions';
import type { ComposerHandle } from '../components/chat/InputArea/index.types';
import { directChatAddRows } from './directChatAddRows';

const WebpagePickerPopover = lazy(() => import('../components/webpages/WebpagePickerPopover'));

// The direct-chat pane (redesign 5.1/5.2): a quiet toolbar (the phone menu,
// the project a chat belongs to, the title and home chip of an open chat, a
// labelled Incognito switch), the chat home
// (greeting, composer, starter chips, Continue) or the conversation, the
// source bar and the Sources drawer, the webpage selection chip and the side
// panels. Opening a document or a webpage next to the chat moved from the
// header into the composer's "+" menu. All chat state stays in AgentHub and
// arrives via props.
interface DirectChatViewProps {
    isMobile: boolean;
    setSidebarOpen: (value: boolean) => void;
    user: HubUser | null;
    notebooksEnabled?: boolean;
    conversationStarted: boolean;
    coworkMode: CoworkMode;
    setCoworkMode: (mode: CoworkMode) => void;
    inCoworkMode?: boolean;
    sidePanelDocumentId: string | null;
    openDocumentInSidePanel: (id: string) => void;
    closeDocumentPanel: () => void;
    canUseWebpagesSide?: boolean;
    webpageButtonRefDirect?: { current: HTMLButtonElement | null };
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
    sendMessage: (text: string, attachments: ChatAttachment[]) => void;
    stopGenerating: () => void;
    isLoading: boolean;
    modelTiers: RetryModelTiers;
    selectedTier: string;
    setSelectedTier: Dispatch<SetStateAction<string>>;
    coworkComposer?: UseCoworkComposerReturn | null;
    activeSkillIds: string[];
    handleToggleSkill: (id: string) => void;
    handleVoiceTurnComplete: (turn: { user?: { content?: string } | null; assistant?: { content?: string; tools?: unknown[] } | null }) => void;
    directSessionSkills: SkillSummary[];
    directActivatedSessionSkillIds: string[];
    directCompletedSessionSkillIds: string[];
    currentDirectConversation: IdRef | null;
    /** The open chat's row in the chat list: its title and sharing as they are now (a rename or a share from the sidebar). */
    currentDirectConversationRow?: ChatHomeSource | null;
    directChatKbs?: { id: string; name: string; document_count: number; usage_contexts: string[] }[] | null;
    directChatKBIds?: string[];
    setDirectChatKBIds: Dispatch<SetStateAction<string[]>>;
    clearWebpageSelection: React.MouseEventHandler<HTMLButtonElement>;
    attachedWebpageSelection: PreviewSelection | null;
    setAttachedWebpageSelection: (value: null) => void;
    retryMessage: (idx: number, tierKey?: string) => void;
    editAndRegenerate: ((idx: number, text: string) => void) | null;
    renderSidePanels: (mode: 'agent' | 'direct') => ReactNode;
    activeProject?: ProjectContextPillProject | null;
    onOpenActiveProject?: (project: { id: string }) => void;
    onLeaveActiveProject: () => void;
    /** "Use a project" in the Tools menu: makes one of my projects this chat's context. Absent: not offered. */
    onUseProject?: (project: Project) => void;
    chatSignals?: ChatSignalsState | null;
    /** Incognito chat (useIncognitoSession): nothing of it is stored. */
    incognito?: boolean;
    onIncognitoChange?: (on: boolean) => void;
    /** The view unmounted: an incognito chat ends here. */
    onLeaveIncognito?: () => void;
    /** "Continue" on the chat home: open one of your recent chats. Without it the section is not shown. */
    onOpenConversation?: ((id: string) => void) | null;
    /** Rename and move the open chat from its title (the hub's handlers and my projects). Without it the title offers neither. */
    chatHome?: ChatHomeActions;
}

const DirectChatView = ({
    isMobile, setSidebarOpen, user,
    conversationStarted, coworkMode, setCoworkMode, coworkComposer = null,
    openDocumentInSidePanel, sidePanelDocumentId, canUseWebpagesSide, sidePanelWebpageId,
    webpagePickerOpen, setWebpagePickerOpen, openWebpageInSidePanel,
    messagesContainerRef, messagesEndRef, shouldForceScrollRef,
    messages, chatInput, setChatInput, sendMessage, stopGenerating, isLoading,
    modelTiers, selectedTier, setSelectedTier,
    activeSkillIds, handleToggleSkill, handleVoiceTurnComplete,
    directSessionSkills, directActivatedSessionSkillIds, directCompletedSessionSkillIds,
    currentDirectConversation, currentDirectConversationRow = null, directChatKbs, directChatKBIds, setDirectChatKBIds,
    attachedWebpageSelection, clearWebpageSelection, setAttachedWebpageSelection,
    retryMessage, editAndRegenerate, renderSidePanels,
    activeProject = null, onOpenActiveProject, onLeaveActiveProject, onUseProject,
    // useChatSignals() from useAgentHubData: the chat-signals notice for the
    // endpoint this chat posts to, and the person's own switch. Both composers
    // below get it, so the empty state and the conversation say the same.
    chatSignals = null,
    incognito = false, onIncognitoChange, onLeaveIncognito,
    onOpenConversation = null, chatHome,
}: DirectChatViewProps) => {
    const { t } = useTranslation();
    useLeaveOnUnmount(onLeaveIncognito);
    // A saved chat that is open has a title and a home; a new or an incognito chat has neither yet.
    const openChatId = conversationStarted && !incognito ? currentDirectConversation?.id || null : null;
    // Incognito offers no tier that runs something stored (Swarm).
    const tiers = (incognito ? incognitoModelTiers(modelTiers) : modelTiers) as RetryModelTiers;
    // The page's handle on its composer: the starter chips and "Add again" reach the box through it.
    const composerRef = useRef<ComposerHandle>(null);
    // The chat's sources (every file, with its state) and where one stopped being usable.
    const sources = useMemo(() => deriveChatSources(messages, isLoading), [messages, isLoading]);
    const lostNotices = useMemo(() => lostSourceNotices(messages), [messages]);
    const [sourcesFocus, setSourcesFocus] = useState<{ open: boolean; name: string | null }>({ open: false, name: null });
    const openSources = (name?: string) => setSourcesFocus({ open: true, name: name ?? null });
    // "Use a project": the project this private chat draws on is a source too, first in the bar.
    const [pickingProject, setPickingProject] = useState(false);
    const projectSource = useMemo(() => projectSourceOf(activeProject, t), [activeProject, t]);
    const barSources = useMemo(() => (projectSource ? [projectSource, ...sources] : sources), [projectSource, sources]);
    const openSource = (name?: string) => {
        const hit = name ? barSources.find(source => source.name === name) : undefined;
        if (hit && hit === projectSource && activeProject) onOpenActiveProject?.(activeProject);
        else openSources(name);
    };
    const useProject = onUseProject && !incognito
        ? { name: activeProject ? activeProject.name || t('sidebar.projects', 'Projects') : null, onToggle: () => (activeProject ? onLeaveActiveProject() : setPickingProject(true)) }
        : null;
    // "From Documents" and "Webpage" in the "+" menu open their pickers above the composer.
    const pickerAnchorRef = useRef<HTMLDivElement>(null);
    const [documentPickerOpen, setDocumentPickerOpen] = useState(false);
    const addRows = directChatAddRows({
        t, incognito: !!incognito, webpages: !!canUseWebpagesSide,
        openDocuments: () => { setWebpagePickerOpen(false); setDocumentPickerOpen(true); },
        openWebpages: () => { setDocumentPickerOpen(false); setWebpagePickerOpen(true); },
    });
    const onChip = (chip: StarterChipId) => {
        const composer = composerRef.current;
        if (!composer) return;
        if (chip === 'document') composer.openFilePicker();
        else if (chip === 'meeting') {
            composer.seed(t('chat_state.seed_meeting', 'Summarise this meeting: the decisions, the action items and who does what.'));
            composer.openMeetingPicker();
        } else if (chip === 'template') composer.openTemplates();
        else composer.seed(t('chat_state.seed_image', 'Create an image of '));
    };
    // The empty state and the conversation render the same composer; only how
    // a send ends (the conversation also drops a picked webpage selection) and
    // the empty state's Shield note differ, so those two stay on the elements.
    const composerProps = {
        onStopGenerating: stopGenerating,
        isLoading,
        directMode: true,
        modelTiers: tiers,
        selectedTier,
        onTierChange: setSelectedTier,
        input: chatInput,
        isMobile,
        setInput: setChatInput,
        user,
        activeSkillIds,
        directSessionSkills,
        directActivatedSessionSkillIds,
        directConversationId: currentDirectConversation?.id,
        onToggleSkill: handleToggleSkill,
        messages,
        onVoiceTurnComplete: handleVoiceTurnComplete,
        chatSignalsNotice: chatSignals?.notice ?? null,
        onChatSignalsCounted: chatSignals?.setCounted ?? null,
        // The Tools menu hands a brief to Cowork, as in an agent chat ("Back to chat" in the
        // Cowork box). An incognito chat stores nothing, so it offers no Cowork.
        cowork: incognito ? null : coworkComposer,
        coworkMode,
        onCoworkModeChange: setCoworkMode,
        availableKBs: directChatKbs,
        selectedKBIds: directChatKBIds,
        onChangeKBIds: setDirectChatKBIds,
        incognito,
        sources: barSources,
        onOpenSources: openSource,
        useProject,
        addRows,
        handleRef: composerRef,
    };
    // The pickers of "From Documents" and "Webpage", anchored just above the composer.
    const sendFromHome = (text: string, attachments: ChatAttachment[]) => { shouldForceScrollRef.current = true; sendMessage(text, attachments); };
    const composerPickers = !incognito && (
        <div ref={pickerAnchorRef} className="relative mx-auto w-full max-w-[760px]">
            {documentPickerOpen && (
                <DocumentPickerPopover
                    anchorRef={pickerAnchorRef}
                    open
                    onClose={() => setDocumentPickerOpen(false)}
                    onSelect={openDocumentInSidePanel}
                    placement="above"
                />
            )}
            {canUseWebpagesSide && (
                <WebpagePickerPopover
                    anchorRef={pickerAnchorRef}
                    open={webpagePickerOpen}
                    onClose={() => setWebpagePickerOpen(false)}
                    onSelect={openWebpageInSidePanel}
                    placement="above"
                />
            )}
        </div>
    );
    return (
                    /* Direct Chat Mode */
                    <>
                        {/* A quiet toolbar: the phone menu, the project this chat
                            belongs to, and a labelled Incognito switch for a new
                            chat. Opening a document or webpage next to the chat
                            lives in the composer's "+" menu now. */}
                        {(isMobile || !conversationStarted || activeProject || openChatId) && (
                            <div className={`relative h-14 flex items-center justify-between gap-2 ${isMobile ? 'px-3' : 'px-6'} bg-[var(--bg-primary)]/80 backdrop-blur-md sticky top-0 z-20 border-b border-[var(--border-subtle)]/50`}>
                                <div className="flex min-w-0 items-center gap-2">
                                    {isMobile && (
                                        <button
                                            onClick={() => setSidebarOpen(true)}
                                            aria-label={t('trust_ui.phone.open_menu', 'Open the menu')}
                                            className="p-1.5 rounded-lg hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)] transition-colors"
                                        >
                                            <Menu className="w-5 h-5" />
                                        </button>
                                    )}
                                    {activeProject && (
                                        <ProjectContextPill
                                            project={activeProject}
                                            compact={isMobile}
                                            onOpen={() => onOpenActiveProject?.(activeProject)}
                                            onLeave={() => onLeaveActiveProject?.()}
                                        />
                                    )}
                                    {openChatId && (
                                        <ChatTitleHome chat={{ ...currentDirectConversation, ...currentDirectConversationRow, id: openChatId }} me={user} actions={chatHome} />
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                    {onIncognitoChange && (
                                        <IncognitoToggle on={incognito} onChange={onIncognitoChange} locked={conversationStarted} />
                                    )}
                                    {isMobile && <PhoneSearchButton />}
                                </div>
                            </div>
                        )}

                        {/* Split Panes: Chat + Workspace */}
                        <div className="flex-1 flex overflow-hidden">
                            {/* Chat Pane */}
                            <div className={`flex-1 flex flex-col min-w-0 border-r [border-color:var(--border-subtle)]! ${incognito ? INCOGNITO_FRAME_CLASS : ''}`} data-incognito={incognito || undefined}>
                                <div ref={messagesContainerRef} className={`flex-1 overflow-y-auto overflow-x-hidden ${isMobile ? 'p-2' : 'p-4'} custom-scrollbar`}>
                                    {incognito && <IncognitoBanner />}
                                    {messages.length === 0 && openChatId && !isLoading && (
                                        <p role="status" className="mx-auto mb-2 max-w-xl rounded-lg bg-[var(--bg-tertiary)] px-4 py-3 text-sm text-[var(--text-secondary)]" data-testid="direct-chat-no-messages">
                                            {t('chat_state.opened_without_messages', 'This chat has no saved messages. The answer may have failed before anything was stored. Send your question again below.')}
                                        </p>
                                    )}
                                    {messages.length === 0 ? (
                                        <EmptyChatState>
                                            {sidePanelDocumentId && !isMobile ? (
                                                // "Ask Bee" on a page: the chat names the page beside it instead of the general home.
                                                <DocumentAskHome documentId={sidePanelDocumentId} onAsk={(text) => sendFromHome(text, [])}>
                                                    {composerPickers}
                                                    <InputArea {...composerProps} onSendMessage={sendFromHome} shieldApplies />
                                                </DocumentAskHome>
                                            ) : (
                                            <ChatHome
                                                userName={user?.name ?? null}
                                                onChip={onChip}
                                                disabledChips={incognito ? ['document', 'meeting', 'template'] : []}
                                                disabledReason={t('chat_state.chip_off_incognito', 'Not in an incognito chat: files and templates have to be stored.')}
                                                continueSection={!incognito && onOpenConversation ? <ContinueSection onOpenConversation={onOpenConversation} /> : null}
                                            >
                                                {composerPickers}
                                                <InputArea {...composerProps} onSendMessage={sendFromHome} shieldApplies />
                                            </ChatHome>
                                            )}
                                        </EmptyChatState>
                                    ) : (
                                        <div className="max-w-full px-6 mx-auto space-y-6 pb-4">
                                            {messages.filter(m => !m.parentId).map((msg, idx) => (
                                                <React.Fragment key={msg.id || idx}>
                                                <MessageItem
                                                    idx={idx}
                                                    msg={msg}
                                                    selectedAgent={{ name: 'Bee', avatar: '💬' } as FeedbackAgent}
                                                    onCopy={(txt) => navigator.clipboard.writeText(String(txt))}
                                                    allMessages={messages}
                                                    conversationId={currentDirectConversation?.id}
                                                    sessionSkills={directSessionSkills}
                                                    liveActivatedSkillIds={directActivatedSessionSkillIds}
                                                    liveCompletedSkillIds={directCompletedSessionSkillIds}
                                                    chatSource="direct"
                                                    onRetry={retryMessage}
                                                    onEditMessage={editAndRegenerate}
                                                    modelTiers={tiers}
                                                    incognito={incognito}
                                                    onOpenSource={openSources}
                                                />
                                                {/* Where a file of this chat stopped being usable, with the way back. */}
                                                {lostNotices.has(msg.id) && (
                                                    <SourceLostNotice
                                                        names={lostNotices.get(msg.id) ?? []}
                                                        onAddAgain={isReadOnlySharedChat(currentDirectConversation) ? null : () => composerRef.current?.openFilePicker()}
                                                    />
                                                )}
                                                </React.Fragment>
                                            ))}
                                            <div ref={messagesEndRef} />
                                        </div>
                                    )}
                                </div>
                                {/* A viewer reading a colleague's shared chat cannot post into it. */}
                                {messages.length > 0 && isReadOnlySharedChat(currentDirectConversation) && <SharedChatReadOnly />}
                                {messages.length > 0 && !isReadOnlySharedChat(currentDirectConversation) && (
                                    <div className="w-full flex flex-col shrink-0">
                                        {attachedWebpageSelection && sidePanelWebpageId && (
                                            <div className="mx-4 mb-2 px-3 py-2 rounded-lg border flex items-start gap-2 [border-color:var(--border-subtle)] [background:var(--bg-secondary)]">
                                                <div className="text-[11px] mt-0.5 text-[var(--accent-primary)]">↳</div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-[11px] font-medium mb-0.5 text-[var(--text-secondary)]">
                                                        {t('chat.direct_selection_from_page', 'Selection from page')}{attachedWebpageSelection.tagName ? ` · <${attachedWebpageSelection.tagName}>` : ''}
                                                    </div>
                                                    <div className="text-[12px] truncate text-[var(--text-primary)]">
                                                        {attachedWebpageSelection.text.length > 140 ? attachedWebpageSelection.text.slice(0, 140) + '…' : attachedWebpageSelection.text}
                                                    </div>
                                                </div>
                                                <button
                                                    onClick={clearWebpageSelection}
                                                    className="p-0.5 rounded hover:bg-[var(--bg-tertiary)]"
                                                    title={t('webpages.chat.selection_remove', 'Remove selection')}
                                                    aria-label={t('webpages.chat.selection_remove', 'Remove selection')}
                                                >
                                                    <X className="w-3.5 h-3.5 text-[var(--text-tertiary)]" />
                                                </button>
                                            </div>
                                        )}
                                        {composerPickers}
                                        <InputArea
                                            onSendMessage={(text: string, attachments: ChatAttachment[]) => {
                                                shouldForceScrollRef.current = true;
                                                sendMessage(text, attachments);
                                                // Single-shot — the user implicitly cleared their pick
                                                // by sending; next message starts fresh.
                                                if (attachedWebpageSelection) setAttachedWebpageSelection(null);
                                            }}
                                            {...composerProps}
                                        />
                                    </div>
                                )}
                            </div>

                            {/* The side panels are workspaces stored with a conversation. */}
                            {!incognito && renderSidePanels('direct')}
                        </div>
                        <SourcesDrawer
                            open={sourcesFocus.open}
                            onClose={() => setSourcesFocus(f => ({ ...f, open: false }))}
                            sources={sources}
                            focusName={sourcesFocus.name}
                        />
                        {pickingProject && onUseProject && <UseProjectDialog onPick={onUseProject} onClose={() => setPickingProject(false)} />}
                    </>
    );
};

export default DirectChatView;
