import { describe, expect, it } from 'vitest';
import { chatSurfaceActive, newChatSelected, projectsRowSelection } from './navSelection';
import { conversationActions } from './sidebarConversations';

/** Exactly one sidebar row is selected: the page in the main column, or the chat on the chat surface. */
const base = { currentPage: 'agents', directChatMode: true, selectedAgent: null, currentDirectConversation: { id: null } };

describe('which sidebar row is selected', () => {
    it.each(['projects', 'meetings', 'documents', 'cowork', 'settings', 'templates'])('"New chat" is not selected on %s', (page) => {
        expect(newChatSelected({ ...base, currentPage: page })).toBe(false);
    });

    it('"New chat" is not selected on Agents or Settings, which open over the chat', () => {
        expect(newChatSelected({ ...base, showMarketplace: true })).toBe(false);
        expect(newChatSelected({ ...base, showSettings: true })).toBe(false);
    });

    it('"New chat" is selected on a chat that has not started', () => {
        expect(newChatSelected(base)).toBe(true);
    });

    it('once the chat has a conversation, its row is selected instead of "New chat"', () => {
        const open = { ...base, currentDirectConversation: { id: 'c1' } };
        expect(newChatSelected(open)).toBe(false);
        const actions = conversationActions({
            chatHistoryMode: 'direct', directChatMode: true, currentDirectConversation: { id: 'c1' },
            onSelectConversation: () => {}, onSelectDirectConversation: () => {}, onDeleteConversation: () => {},
        }, chatSurfaceActive(open));
        expect(actions.convIsActive({ id: 'c1' })).toBe(true);
    });

    it('the open chat\'s row is not selected while another page holds the main column', () => {
        const onProjects = { ...base, currentPage: 'projects', currentDirectConversation: { id: 'c1' } };
        const actions = conversationActions({
            chatHistoryMode: 'direct', directChatMode: true, currentDirectConversation: { id: 'c1' },
            onSelectConversation: () => {}, onSelectDirectConversation: () => {}, onDeleteConversation: () => {},
        }, chatSurfaceActive(onProjects));
        expect(actions.convIsActive({ id: 'c1' })).toBe(false);
    });

    it('selects "All projects" on the list and the project inside one', () => {
        expect(projectsRowSelection('projects', null)).toEqual({ allProjects: true, projectId: null });
        expect(projectsRowSelection('projects', 'p1')).toEqual({ allProjects: false, projectId: 'p1' });
        expect(projectsRowSelection('cowork', 'p1')).toEqual({ allProjects: false, projectId: null });
    });
});
