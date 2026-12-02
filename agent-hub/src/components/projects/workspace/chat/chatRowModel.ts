import type { ItemPin } from '../../frame/useItemPin';
import type { ChatListItem } from './useChatList';

/** What every row of the Chats tab shares. */
export interface ChatRowContext {
    projectId: string;
    me: string | null;
    isOwner: boolean;
    nameOf: (userId: string | null | undefined) => string;
    /** How many people are in the project: who a team chat is with. */
    peopleCount: number;
    /** The reader may write here (editor or owner). */
    canShare: boolean;
    busyKey: string | null;
    onOpen: (item: ChatListItem) => void;
    onShare: (item: ChatListItem, share: boolean) => void;
    /** "Pin for everyone" on the chats the members can read (editors and owners). */
    pin?: ItemPin;
}

/** A team chat of the project, or an AI chat that was made one: every member can read it. */
export const isTeamItem = (item: ChatListItem): boolean => item.kind === 'team' || item.shared;
