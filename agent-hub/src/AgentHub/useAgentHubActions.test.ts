import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import useAgentHubActions from './useAgentHubActions';
import type { UseAgentHubActionsArgs } from './useAgentHubActions.types';
import type { ConversationRow } from './useConversationMeta';

/** The hub's actions with the state they read; every setter and callback not given is a recording stub. */
function actions(given: Partial<UseAgentHubActionsArgs>) {
    const stubs = new Map<PropertyKey, ReturnType<typeof vi.fn>>();
    const args = new Proxy(given, {
        get: (target, key) => {
            if (key in target) return target[key as keyof UseAgentHubActionsArgs];
            if (key === 'canWriteConversation') return () => true;
            if (!stubs.has(key)) stubs.set(key, vi.fn());
            return stubs.get(key);
        },
    }) as UseAgentHubActionsArgs;
    const { result } = renderHook(() => useAgentHubActions(args));
    return { result, stub: (key: keyof UseAgentHubActionsArgs) => stubs.get(key) ?? vi.fn() };
}

/** What a list setter makes of the list it is given. */
const appliedTo = (setter: ReturnType<typeof vi.fn>, list: ConversationRow[]) => {
    const update = setter.mock.calls.at(-1)?.[0] as (prev: ConversationRow[]) => ConversationRow[];
    return update(list);
};

it.each([true, false])('clears the previous draft on New chat (direct mode %s)', (directChatMode) => {
    const { result, stub } = actions({ directChatMode, selectedAgent: { id: 'a1' } });
    act(() => result.current.handleNewChat());
    expect(stub('setChatInput')).toHaveBeenCalledWith('');
});

describe('a direct chat that went away by itself (an untouched new file left behind)', () => {
    it('is current no more and leaves the chat lists', () => {
        const { result, stub } = actions({ directChatMode: true, currentDirectConversation: { id: 'x1' } });
        act(() => result.current.handleDirectConversationGone('x1'));
        expect(stub('setCurrentDirectConversation')).toHaveBeenCalledWith(null);
        expect(stub('setMessages')).toHaveBeenCalledWith([]);
        expect(appliedTo(stub('setDirectConversations'), [{ id: 'x1' }, { id: 'y' }] as ConversationRow[])).toEqual([{ id: 'y' }]);
    });

    it('leaves the chat on screen alone when another chat went', () => {
        const { result, stub } = actions({ directChatMode: true, currentDirectConversation: { id: 'kept' } });
        act(() => result.current.handleDirectConversationGone('x2'));
        expect(stub('setCurrentDirectConversation')).not.toHaveBeenCalled();
        expect(stub('setMessages')).not.toHaveBeenCalled();
    });

    it('does not clear a draft or supersede an in-flight selection when the old chat disappears', () => {
        const { result, stub } = actions({
            directChatMode: true, currentDirectConversation: { id: 'old' }, canWriteConversation: () => false,
        });
        act(() => result.current.handleDirectConversationGone('old'));
        expect(stub('cancelSelection')).not.toHaveBeenCalled();
        expect(stub('setChatInput')).not.toHaveBeenCalled();
        expect(stub('setMessages')).not.toHaveBeenCalled();
    });
});

describe('a chat made for a file and left here without a word', () => {
    afterEach(() => { vi.unstubAllGlobals(); });
    const intro = { role: 'assistant', content: '', fileOpen: { name: 'Brief.docx', version: 3, canEdit: true } };

    it('stays when its person said something in it in another tab', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ conversation: { id: 'e5' }, messages: [intro, { role: 'user', content: 'Maak hem korter' }] }));
        const { result } = actions({ directChatMode: true, currentDirectConversation: null });
        expect(await result.current.handleDropUntouchedDirectConversation('e5')).toBe(false);
        expect(calls.map((c) => c.method)).toEqual(['GET']);
    });

    it('goes when nobody said anything in it', async () => {
        const calls = stubRecordingFetch((call) => jsonResponse(call.method === 'GET' ? { conversation: { id: 'e6' }, messages: [intro] } : { success: true }));
        const { result } = actions({ directChatMode: true, currentDirectConversation: null });
        expect(await result.current.handleDropUntouchedDirectConversation('e6')).toBe(true);
        expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(['GET /ai/direct/conversations/e6', 'DELETE /ai/direct/conversations/e6']);
    });
});
