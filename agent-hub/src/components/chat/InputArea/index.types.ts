import type { DocumentPanel } from './oneSpaceDocument';
import type { ComposerAttachment } from './useFileIntake';
import type { SkillsPopoverProps } from '../../skills/SkillsPopover';
import type { VoiceTurn } from '../Voice/useVoiceSession.types';
import type { CoworkMode } from '../../cowork/CoworkModeSwitch';
import type React from 'react';
import type { ModelTierMap } from '@/hooks/useModelTierSelection';
import type { KnowledgeBase } from '@/hooks/useKnowledgeBases';
import type { ChatMessage } from '@/hooks/useChatEngine/types';
import type { UseCoworkComposerReturn } from '../../cowork/useCoworkComposer';
import type { NoticeModel } from '../chatSignals/chatSignalsModel';
import type { ChatSourceItem } from '../sources/chatSources';
import type { ComposerAddRow } from './composerTools';
import type { MentionCandidate } from '@/components/projects/workspace/chat/mentions';

/**
 * What a team chat adds to the standard composer, and what it leaves out. A
 * team chat's message goes to the members first and to Bee only when asked,
 * and it carries text only: the "+" menu keeps the page's own rows and "Fill
 * in a template", the Tools menu the page's own rows, and files, web search,
 * apps, memory and voice mode are not offered.
 */
export interface ComposerTeamChat {
    /** Who and what `@` offers: colleagues, Bee, and items of the project. */
    candidates: readonly MentionCandidate[];
    /** A candidate was picked from the `@` menu. */
    onPick?: (candidate: MentionCandidate) => void;
    /** A press the page takes before the composer does (ArrowUp edits my last message, Escape leaves a reply). True: taken. */
    onPress?: (event: React.KeyboardEvent<HTMLTextAreaElement>, input: string) => boolean;
    /** Rows of the Tools menu that are this chat's own ("Bee answers…"). */
    toolRows?: readonly ComposerAddRow[];
    /** The name of the box for a screen reader ("Message the team"). */
    label?: string;
}

/** What a page may do with its composer: a starter chip, "Add again" in the conversation. */
export interface ComposerHandle {
    /** The file picker (call it from a click: browsers only open it inside a gesture). */
    openFilePicker: () => void;
    /** The "+" menu with the template picker open; nothing where templates are not offered. */
    openTemplates: () => void;
    /** The meeting picker: a meeting's notes become a file of this chat. */
    openMeetingPicker: () => void;
    /** Put the start of a request in the box and the cursor after it. */
    seed: (text: string) => void;
    /** Switch Image on (what is typed becomes the image's description), or start the sentence where there is no switch. */
    startImage: () => void;
    /** Whether "Fill in a template" is offered here. */
    canFillTemplate: boolean;
}

export interface InputAreaProps {
    onSendMessage: (input: string, attachments: ComposerAttachment[], activeThreadParent?: { id: string }) => unknown;
    selectedAgent?: { id?: string; name?: string; model?: unknown; config?: { disableExternalTools?: boolean; [key: string]: unknown } | null } | null;
    user?: { id?: string; name?: string; displayName?: unknown; betaFeatures?: string[]; simpleMode?: boolean; username?: string; permissions?: string[] | null; isAdmin?: boolean; memoryEnabled?: boolean; orgMemoryEnabled?: boolean } | null;
    activeSkillIds?: string[];
    directSessionSkills?: SkillsPopoverProps['directSessionSkills'];
    directActivatedSessionSkillIds?: string[];
    onVoiceTurnComplete?: ((turn: VoiceTurn) => void) | null;
    onCoworkModeChange?: ((mode: CoworkMode) => void) | null;
    toolbarExtra?: React.ReactNode;
    onStopGenerating?: () => void;
    isLoading?: boolean;
    activeThreadParent?: { id: string };
    threadTitle?: string;
    onExitThread?: React.MouseEventHandler<HTMLButtonElement>;
    warningText?: string | null;
    directMode?: boolean;
    modelTiers?: ModelTierMap;
    selectedTier?: string;
    onTierChange?: (tier: string) => void;
    input: string;
    setInput: (value: string) => void;
    agentIntegrations?: string[] | null;
    isMobile?: boolean;
    agentAttachedSkillIds?: string[];
    directConversationId?: string | null;
    /** Advertised by a signed-in connector, on the ordinary private chat only. */
    oneSpacePageVersion?: number;
    /** The verified, compact OneSpace host provides the source and permission controls. */
    oneSpaceCompact?: boolean;
    panelGreeting?: React.ReactNode;
    oneSpaceScreenOnly?: boolean;
    oneSpaceFlow?: boolean;
    oneSpaceFiles?: DocumentPanel | null;
    onOfficeMode?: (active: boolean) => void;
    onToggleSkill?: (id: string) => void;
    /** "@" with a document's name opens it beside the chat (a reference: a document id, or a notebook's). */
    onMentionDocument?: ((ref: string) => void) | null;
    /** Direct chat shows the knowledge picker only once the server has supplied its list. Null means the list is unavailable. */
    availableKBs?: KnowledgeBase[] | null;
    selectedKBIds?: string[] | null;
    onChangeKBIds?: (ids: string[]) => void;
    /** The current conversation also supplies the voice history. */
    messages?: ChatMessage[] | null;
    /** Pass the mode and its setter with the Cowork composer. A Cowork send creates an independent run. */
    cowork?: UseCoworkComposerReturn | null;
    coworkMode?: CoworkMode;
    placeholder?: string | null;
    /** Use the smaller notebook and webpage composer with the caller’s placeholder. */
    compact?: boolean;
    /** If the server refused a search, show its reason on the disabled search switch. */
    webSearchUnavailable?: string | null;
    /** Number of ready sources. Omit the pill entirely when the count is unknown. */
    sourceCount?: number | null;
    /** Opt in only on a route that applies the privacy shield. Authentication alone cannot establish that. */
    shieldApplies?: boolean;
    /** The host supplies the notice and opt-out for the exact route that receives this question. */
    chatSignalsNotice?: NoticeModel | null;
    /** Knowledge bases whose query-log notice sits under the box. Omitted: the bases picked in a direct chat. */
    kbNoticeIds?: readonly string[] | null;
    onChatSignalsCounted?: ((counted: boolean) => Promise<void> | void) | null;
    /**
     * Incognito chat: nothing of it is stored, so nothing that needs storing is
     * offered. Attachments (picker, drop, paste, Drive / Gmail) are refused with
     * the reason on the attach row, memory shows locked off, and voice mode,
     * which runs its own session, is not offered.
     */
    incognito?: boolean;
    /** Every file of this chat with its state: the source bar above the box. Null: this surface has none. */
    sources?: readonly ChatSourceItem[] | null;
    /** What a source chip opens (the chat's Sources drawer, at that file). */
    onOpenSources?: ((name?: string) => void) | null;
    /** Rows the page adds under "Add" in the "+" menu (From Documents, a webpage). */
    addRows?: readonly ComposerAddRow[];
    /** The page's handle on this composer (ComposerHandle). */
    handleRef?: React.Ref<ComposerHandle>;
    /**
     * "Use a project" in the Tools menu of a private chat: the project in use (its name), or null for none, and
     * what the row does (switch it off, or let the page ask which project). Absent: not offered.
     */
    useProject?: { name: string | null; onToggle: () => void } | null;
    /** This composer writes in a team chat (ComposerTeamChat). */
    teamChat?: ComposerTeamChat | null;
    /**
     * The Image switch, owned by a page whose chat reads it (the direct chat): on, every message sent from here asks
     * for an image until it is switched off. Absent: "Image" only starts the sentence, the chat decides.
     */
    imageSwitch?: ImageSwitch | null;
}

/** The composer's Image switch: its state and how to change it. */
interface ImageSwitch {
    on: boolean;
    onChange: (on: boolean) => void;
}
