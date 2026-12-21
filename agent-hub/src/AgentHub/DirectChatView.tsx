import { usePrivateChatMode } from './usePrivateChatMode';
import { Menu } from 'lucide-react';
import React, { Suspense, useMemo, useRef, useState } from 'react';
import DocumentPickerPopover from './DocumentPickerPopover';
import EmptyChatState from './EmptyChatState';
import DocumentAskHome from '@/pages/documents/DocumentAskHome';
import NoSavedMessagesNotice from './NoSavedMessagesNotice';
import { useLeaveOnUnmount } from './useIncognitoSession';
import ChatHome, { type StarterChipId } from '../components/chat/home/ChatHomeConnected';
import ConversationComposer, { HomeComposer } from './ConversationComposer';
import JumpToLatest from '../components/chat/JumpToLatest';
import MessageItem from '../components/chat/MessageItem';
import ChatTitleHome, { type ChatHomeActions, type ChatHomeSource } from '../components/chat/ChatTitleHome';
import ProjectContextPill from '../components/chat/ProjectContextPill';
import SharedChatReadOnly, { isReadOnlySharedChat } from '../components/chat/SharedChatReadOnly';
import { lostSourceNotices } from '../components/chat/sources/chatSources';
import { chatFileList } from '../components/chat/sources/chatFileList';
import { ChatFilesContext } from '../components/chat/sources/chatFilesContext';
import ChatPlaceProvider from '../components/chat/ChatPlaceProvider';
import SourceLostNotice from '../components/chat/sources/SourceLostNotice';
import SourcesDrawer from '../components/chat/sources/SourcesDrawer';
import SourcesMenu from '../components/chat/sources/SourcesMenu';
import { projectSourceOf, UseProjectDialog } from '../components/chat/sources/UseProject';
import IncognitoBanner from '../components/chat/incognito/IncognitoBanner';
import { INCOGNITO_FRAME_CLASS } from '../components/chat/incognito/incognitoChat';
import IncognitoToggle from '../components/chat/incognito/IncognitoToggle';
import { lazy } from '../utils/lazyWithReload';
import { useTranslation } from '../hooks/useTranslation';
import { useImageSwitch } from '../components/chat/useImageSwitch';
import type { UseCoworkComposerReturn } from '../components/cowork/useCoworkComposer';
import type { ProjectContextPillProject } from '../components/chat/ProjectContextPill';
import type { Project } from '../api/queries/projects';
import type { ChatSignalsState } from '../components/chat/chatSignals/useChatSignals';
import type { CoworkMode } from '../components/cowork/CoworkModeSwitch';
import type { ChatMessage } from '../components/chat/MessageItem/messageTypes';
import type { RetryModelTiers } from '../components/chat/MessageItem/MessageActionsRow';
import type { SkillSummary } from '../hooks/useChatEngine/types';
import type { ChatAttachment } from '../hooks/useChatEngine/historyAttachment';
import type { ResendOptions } from '../hooks/useChatEngine/imageRequest';
import type { PreviewSelection } from '../pages/webpages/preview/usePreviewToken';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { HubUser, IdRef } from './useAgentHubData';
import { PhoneSearchButton } from '../components/shell/phone/PhoneTopBar';
import type { FeedbackAgent } from '../components/chat/MessageItem/useMessageActions';
import type { ComposerHandle } from '../components/chat/InputArea/index.types';
import { directChatAddRows } from './directChatAddRows';
import { pickLibraryFile } from './libraryPick';
import { toast } from '../components/shared/Toast';
import type { SideFileState } from './useSideFileState';
import keepComposerFocus from './keepComposerFocus';
import type { FormReply } from '../hooks/useChatEngine';

const WebpagePickerPopover = lazy(() => import('../components/webpages/WebpagePickerPopover'));

/** AgentHub owns the chat state and passes it to the home and conversation composers. */
export interface DirectChatViewProps {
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
    /** Sends the answers of an AI's ask_user card (useChatEngine.answerForm). */
    answerForm?: (reply: FormReply) => void;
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
    /** The file beside the chat and what is selected in it (useSideFileState). */
    sideFile?: SideFileState | null;
    retryMessage: (idx: number, tierKey?: string, options?: ResendOptions) => void;
    editAndRegenerate: ((idx: number, text: string, options?: ResendOptions) => void) | null;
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
    /** Rename and move the open chat from its title (the hub's handlers and my projects). Without it the title offers neither. */
    chatHome?: ChatHomeActions;
    /** A row the server put in this chat (a file from Documents): shown at the end of the chat. */
    addChatMessage?: (message: Record<string, unknown>) => void;
}

const DirectChatView = (props: DirectChatViewProps) => {
    const {
        isMobile, setSidebarOpen, user,
        conversationStarted, coworkMode, setCoworkMode, coworkComposer = null,
        openDocumentInSidePanel, sidePanelDocumentId, canUseWebpagesSide, sidePanelWebpageId,
        webpagePickerOpen, setWebpagePickerOpen, openWebpageInSidePanel,
        messagesContainerRef, messagesEndRef, shouldForceScrollRef,
        messages, chatInput, setChatInput, sendMessage, stopGenerating, isLoading,
        selectedTier, setSelectedTier,
        activeSkillIds, handleToggleSkill, handleVoiceTurnComplete,
        directSessionSkills, directActivatedSessionSkillIds, directCompletedSessionSkillIds,
        currentDirectConversation, currentDirectConversationRow = null, directChatKbs, directChatKBIds, setDirectChatKBIds,
        attachedWebpageSelection, setAttachedWebpageSelection, sideFile = null,
        retryMessage, editAndRegenerate, answerForm, renderSidePanels,
        activeProject = null, onOpenActiveProject, onLeaveActiveProject, onUseProject,
        // useChatSignals() from useAgentHubData: the chat-signals notice for the
        // endpoint this chat posts to, and the person's own switch. Both composers
        // below get it, so the empty state and the conversation say the same.
        chatSignals = null,
        incognito = false, onIncognitoChange, onLeaveIncognito,
        chatHome, addChatMessage,
    } = props;
    const { t } = useTranslation();
    useLeaveOnUnmount(onLeaveIncognito);
    const { tiers, officeMode, openChatId, oneSpaceCompact, oneSpace } = usePrivateChatMode(props);
    // The page's handle on its composer: the starter chips and "Add again" reach the box through it.
    const composerRef = useRef<ComposerHandle>(null);
    // The chat's files (one row per file with its versions, and the pictures) and where one stopped being usable.
    const chatFiles = useMemo(() => chatFileList(messages, isLoading), [messages, isLoading]);
    const lostNotices = useMemo(() => lostSourceNotices(messages), [messages]);
    const [sourcesFocus, setSourcesFocus] = useState<{ open: boolean; name: string | null }>({ open: false, name: null });
    const openSources = (name?: string) => setSourcesFocus({ open: true, name: name ?? null });
    // "Use a project": the project this private chat draws on is a source too, listed after the files.
    const [pickingProject, setPickingProject] = useState(false);
    const projectSource = useMemo(() => projectSourceOf(activeProject, t), [activeProject, t]);
    const otherSources = useMemo(() => (projectSource ? [projectSource] : []), [projectSource]);
    const openSource = (name?: string) => {
        if (name && projectSource && name === projectSource.name && activeProject) onOpenActiveProject?.(activeProject);
        else openSources(name);
    };
    const useProject = onUseProject && !incognito
        ? { name: activeProject ? activeProject.name || t('sidebar.projects', 'Projects') : null, onToggle: () => (activeProject ? onLeaveActiveProject() : setPickingProject(true)) }
        : null;
    // "From Documents" and "Webpage" in the "+" menu open their pickers beside the menu (ComposerPills mounts them).
    const pickerAnchorRef = useRef<HTMLDivElement>(null);
    const [documentPickerOpen, setDocumentPickerOpen] = useState(false);
    const openDocuments = (open: boolean) => { if (open) setWebpagePickerOpen(false); setDocumentPickerOpen(open); };
    const openWebpages = (open: boolean) => { if (open) setDocumentPickerOpen(false); setWebpagePickerOpen(open); };
    const addRows = directChatAddRows({
        t, incognito: !!incognito,
        documents: {
            open: documentPickerOpen, onOpenChange: openDocuments,
            node: (
                <div className="relative">
                    <DocumentPickerPopover anchorRef={pickerAnchorRef} open={documentPickerOpen} onClose={() => setDocumentPickerOpen(false)}
                        onSelect={openDocumentInSidePanel} placement="above"
                        onPickFile={(row) => { void pickLibraryFile(row, { conversationId: openChatId, addMessage: (m) => addChatMessage?.(m), failed: (name) => toast.error(t('chat.documents_picker_file_failed', '{name} could not be added to the chat.', { name })) }); }} />
                </div>
            ),
        },
        webpages: canUseWebpagesSide ? {
            open: webpagePickerOpen, onOpenChange: openWebpages,
            node: (
                <div className="relative">
                    <Suspense fallback={null}>
                        <WebpagePickerPopover anchorRef={pickerAnchorRef} open={webpagePickerOpen} onClose={() => setWebpagePickerOpen(false)}
                            onSelect={openWebpageInSidePanel} placement="above" />
                    </Suspense>
                </div>
            ),
        } : null,
    });
    // A file shown beside the chat from the composer is the sent copy once the message goes.
    // The home's box gives way to the conversation's: the focus follows (keepComposerFocus).
    const sendFromHome = (text: string, attachments: ChatAttachment[]) => { shouldForceScrollRef.current = true; sendMessage(text, attachments); sideFile?.sent(attachments.map((a) => a.name)); keepComposerFocus(); };
    const onChip = (chip: StarterChipId) => {
        const composer = composerRef.current;
        if (!composer) return;
        if (chip === 'document') composer.openFilePicker();
        else if (chip === 'meeting') {
            composer.seed(t('chat_state.seed_meeting', 'Summarise this meeting: the decisions, the action items and who does what.'));
            composer.openMeetingPicker();
        } else if (chip === 'template') composer.openTemplates();
        else composer.startImage();
    };
    // The Image switch: one for the home and the conversation composers, kept per person, so it stays on past the
    // first message and in a new chat, and a regenerate or an edit while it is on asks for an image too.
    const [imageOn, setImageOn] = useImageSwitch();
    const resend: ResendOptions = { createImage: imageOn && !incognito };
    // The empty state and the conversation render the same composer; only how
    // a send ends (the conversation also drops a picked webpage selection) and
    // the empty state's Shield note differ, so those two stay on the elements.
    const composerProps = {
        onStopGenerating: stopGenerating,
        isLoading,
        directMode: true,
        ...oneSpace,
        imageSwitch: { on: imageOn, onChange: setImageOn },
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
        cowork: incognito ? null : coworkComposer, onMentionDocument: incognito ? null : openDocumentInSidePanel, // "@" a document: open it beside the chat
        coworkMode,
        onCoworkModeChange: setCoworkMode,
        availableKBs: directChatKbs,
        selectedKBIds: directChatKBIds,
        onChangeKBIds: setDirectChatKBIds,
        incognito,
        useProject,
        addRows,
        handleRef: composerRef,
    };
    return (
                    /* Direct Chat Mode */
                    <>
                        {/* A quiet toolbar: the phone menu, the project this chat belongs to, and a labelled Incognito
                            switch for a new chat. Always there, without a line (GUI review 2026-11-30): absent between
                            sending and the chat getting its id, it made the first message jump. */}
                        {(
                            <div className={`relative shrink-0 flex items-center justify-between gap-2 ${oneSpaceCompact ? 'min-h-9 px-2 pointer-coarse:min-h-11' : isMobile ? 'h-12 px-3' : 'h-12 px-4'} bg-[var(--bg-primary)]`} data-testid="chat-top-bar">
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
                                            onLeave={conversationStarted || openChatId ? undefined : () => onLeaveActiveProject?.()}
                                        />
                                    )}
                                    {openChatId && (
                                        <ChatTitleHome chat={{ ...currentDirectConversation, ...currentDirectConversationRow, id: openChatId }} me={user} actions={chatHome} />
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                    <SourcesMenu files={chatFiles} others={otherSources} onOpen={openSource} onAdd={incognito || officeMode ? null : () => composerRef.current?.openFilePicker()} />
                                    {onIncognitoChange && (
                                        <IncognitoToggle on={incognito} onChange={onIncognitoChange} locked={conversationStarted || officeMode} />
                                    )}
                                    {isMobile && <PhoneSearchButton />}
                                </div>
                            </div>
                        )}

                        {/* Split Panes: Chat + Workspace (the file panel lies over the chat when the row is narrow); both know the chat's files */}
                        <ChatFilesContext.Provider value={chatFiles}>
                        <ChatPlaceProvider conversationId={openChatId} project={currentDirectConversationRow?.project_id} sharedScope={currentDirectConversation?.shared_scope}>
                        <div className="relative flex-1 flex overflow-hidden">
                            {/* Chat Pane */}
                            <div className={`flex-1 flex flex-col min-w-0 [&:not(:last-child)]:border-r [border-color:var(--border-subtle)]! ${incognito ? INCOGNITO_FRAME_CLASS : ''}`} data-incognito={incognito || undefined}>
                                <div
                                    // Following the bottom on resize would scroll the empty panel past its input when the keyboard opens.
                                    ref={oneSpace.oneSpaceCompact && messages.length === 0 ? null : messagesContainerRef}
                                    className={`flex-1 overflow-y-auto overflow-x-hidden ${isMobile ? 'p-2' : 'p-4'} custom-scrollbar`}
                                >
                                    {incognito && <IncognitoBanner />}
                                    {messages.length === 0 && openChatId && !isLoading && <NoSavedMessagesNotice />}
                                    {messages.length === 0 ? (
                                        <EmptyChatState>
                                            {oneSpace.oneSpaceCompact ? (
                                                <div className="w-full max-w-[760px]" data-testid="onespace-home">
                                                    <HomeComposer key={currentDirectConversation?.id} composerProps={composerProps} composerRef={composerRef} onSend={sendFromHome} sideFile={sideFile} />
                                                </div>
                                            ) : sidePanelDocumentId && !isMobile ? (
                                                // "Ask Bee" on a page: the chat names the page beside it instead of the general home.
                                                <DocumentAskHome documentId={sidePanelDocumentId} onAsk={(text) => sendFromHome(text, [])}>
                                                    <HomeComposer key={currentDirectConversation?.id} composerProps={composerProps} composerRef={composerRef} onSend={sendFromHome} sideFile={sideFile} />
                                                </DocumentAskHome>
                                            ) : (
                                            <ChatHome
                                                userName={(user?.displayName as string | undefined) ?? user?.name ?? null}
                                                onChip={onChip}
                                                disabledChips={officeMode ? ['document', 'meeting', 'template', 'image'] : incognito ? ['document', 'meeting', 'template'] : []}
                                                disabledReason={officeMode ? t('chat.composer.nextcloud_document', 'Office only · Web and memory off') : t('chat_state.chip_off_incognito', 'Not in an incognito chat: files and templates have to be stored.')}
                                            >
                                                <HomeComposer key={currentDirectConversation?.id} composerProps={composerProps} composerRef={composerRef} onSend={sendFromHome} sideFile={sideFile} />
                                            </ChatHome>
                                            )}
                                        </EmptyChatState>
                                    ) : (
                                        <div className={`max-w-full mx-auto ${oneSpaceCompact ? 'px-1.5 space-y-4 pb-3' : 'px-6 space-y-6 pb-4'}`}>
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
                                                    onRetry={(i: number, tier?: string) => retryMessage(i, tier, resend)}
                                                    onContinue={() => sendMessage(t('chat_flow.continue_prompt', 'Please continue where you stopped.'), [])}
                                                    onEditMessage={editAndRegenerate && ((i: number, text: string) => editAndRegenerate(i, text, resend))}
                                                    modelTiers={tiers}
                                                    incognito={incognito}
                                                    onOpenSource={openSources}
                                                    onAnswerForm={answerForm && !isReadOnlySharedChat(currentDirectConversation) ? (reply) => { shouldForceScrollRef.current = true; answerForm(reply); } : null}
                                                    chatBusy={isLoading}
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
                                    <div className="relative w-full flex flex-col shrink-0" data-chat-composer>
                                        <JumpToLatest containerRef={messagesContainerRef} endRef={messagesEndRef} />
                                        <ConversationComposer
                                            key={currentDirectConversation?.id}
                                            composerProps={composerProps}
                                            composerRef={composerRef}
                                            onSend={(text: string, attachments: ChatAttachment[]) => { shouldForceScrollRef.current = true; sendMessage(text, attachments); }}
                                            attachedWebpageSelection={attachedWebpageSelection}
                                            sidePanelWebpageId={sidePanelWebpageId}
                                            clearWebpageSelection={() => setAttachedWebpageSelection(null)}
                                            sideFile={sideFile}
                                        />
                                    </div>
                                )}
                            </div>

                            {/* The side panels are workspaces stored with a conversation. */}
                            {!incognito && renderSidePanels('direct')}
                        </div>
                        </ChatPlaceProvider>
                        </ChatFilesContext.Provider>
                        <SourcesDrawer
                            open={sourcesFocus.open}
                            onClose={() => setSourcesFocus(f => ({ ...f, open: false }))}
                            files={chatFiles}
                            onAdd={incognito || officeMode ? null : () => composerRef.current?.openFilePicker()}
                            focusName={sourcesFocus.name}
                        />
                        {pickingProject && onUseProject && <UseProjectDialog onPick={onUseProject} onClose={() => setPickingProject(false)} />}
                    </>
    );
};

export default DirectChatView;
