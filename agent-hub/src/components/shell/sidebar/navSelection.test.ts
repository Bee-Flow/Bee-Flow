import { describe, expect, it } from 'vitest';
import { chatSurfaceActive, selectedPlace } from './navSelection';
import { conversationActions } from './sidebarConversations';

/** One place is selected, by the home of what the main column shows; "New chat" is an action and never selected. */
const home = { currentPage: 'agents', directChatMode: true, selectedAgent: null, currentDirectConversation: { id: null } };

describe('which sidebar place is selected', () => {
    it.each([['projects', 'projects'], ['documents', 'documents'], ['cowork', 'cowork']])('%s selects %s', (page, place) => {
        expect(selectedPlace({ ...home, currentPage: page })).toBe(place);
    });

    it('the home of a new chat selects nothing: New chat is a button, not a place', () => {
        expect(selectedPlace(home)).toBeNull();
    });

    it('Settings, Studio and the published apps select nothing', () => {
        expect(selectedPlace({ ...home, showSettings: true })).toBeNull();
        expect(selectedPlace({ ...home, currentPage: 'studio' })).toBeNull();
        expect(selectedPlace({ ...home, currentPage: 'apps' })).toBeNull();
    });

    it('Approvals is a place under More: it selects none of the places', () => {
        expect(selectedPlace({ ...home, currentPage: 'studio' })).toBeNull();
    });

    it('the Agents page selects Agents', () => {
        expect(selectedPlace({ ...home, showMarketplace: true })).toBe('agents');
    });

    it('a private chat selects no place (its row in the chat list is lit), a chat in a project selects Projects', () => {
        const open = { ...home, currentDirectConversation: { id: 'c1' } };
        expect(selectedPlace(open)).toBeNull();
        expect(selectedPlace({ ...open, activeProject: { id: 'p1' } })).toBe('projects');
    });

    it('an agent chat with a conversation selects no place', () => {
        expect(selectedPlace({ ...home, directChatMode: false, selectedAgent: { id: 'a1' }, currentConversation: { id: 'c2' } })).toBeNull();
    });

    it('once the chat has a conversation, its row in the recent chats is selected', () => {
        const open = { ...home, currentDirectConversation: { id: 'c1' } };
        const actions = conversationActions({
            chatHistoryMode: 'direct', directChatMode: true, currentDirectConversation: { id: 'c1' },
            onSelectConversation: () => {}, onSelectDirectConversation: () => {}, onDeleteConversation: () => {},
        }, chatSurfaceActive(open));
        expect(actions.convIsActive({ id: 'c1' })).toBe(true);
    });

    it('the open chat\'s row is not selected while another page holds the main column', () => {
        const onProjects = { ...home, currentPage: 'projects', currentDirectConversation: { id: 'c1' } };
        const actions = conversationActions({
            chatHistoryMode: 'direct', directChatMode: true, currentDirectConversation: { id: 'c1' },
            onSelectConversation: () => {}, onSelectDirectConversation: () => {}, onDeleteConversation: () => {},
        }, chatSurfaceActive(onProjects));
        expect(actions.convIsActive({ id: 'c1' })).toBe(false);
    });
    it('a page opened after the Agents page selects that page, not Agents', () => {
        expect(selectedPlace({ currentPage: 'documents', showMarketplace: true })).toBe('documents');
        // Meetings is a place of More, drawn above the Agents page, which is not lit underneath (More or its own row is).
        expect(selectedPlace({ currentPage: 'meetings', showMarketplace: true })).toBeNull();
        expect(selectedPlace({ currentPage: 'agents', showMarketplace: true })).toBe('agents');
    });
    it('Agents opened from Projects selects Agents: the projects stay underneath it, and it is what is on screen', () => {
        expect(selectedPlace({ currentPage: 'projects', showMarketplace: true })).toBe('agents');
        expect(selectedPlace({ currentPage: 'projects', showMarketplace: false })).toBe('projects');
    });
    it('my tasks are no place of the menu: the address tells them from Projects, and More lights for them', () => {
        expect(selectedPlace({ currentPage: 'projects', pathname: '/app/tasks' })).toBeNull();
        expect(selectedPlace({ currentPage: 'projects', pathname: '/app/tasks/board/t1' })).toBeNull();
        expect(selectedPlace({ currentPage: 'projects', pathname: '/app/projects' })).toBe('projects');
        expect(selectedPlace({ currentPage: 'projects', pathname: '/app/tasks', showMarketplace: true })).toBe('agents');
    });
});
