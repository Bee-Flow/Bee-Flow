// Which conversation the chat on screen is, and the project it is in: for what a file card offers ("Save to
// Documents", or to the project for a project chat). Without a provider (another kind of chat) a card offers neither.
import { createContext, useContext } from 'react';

export interface ChatPlace { conversationId: string; projectId: string | null }

export const ChatPlaceContext = createContext<ChatPlace | null>(null);

export const useChatPlace = (): ChatPlace | null => useContext(ChatPlaceContext);

