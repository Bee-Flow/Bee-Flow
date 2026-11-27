import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { NoticeModel } from '../components/chat/chatSignals/chatSignalsModel';
import { directChatViewProps, renderDirectChatView, stubEmptyFetch } from '../test/directChatViewKit';

/**
 * Conversations shared into a project are direct chats too: a member who may
 * post sees the chat-signals line under the composer (their turns count as
 * `direct`), and a member who may only read gets no composer, so no line and
 * nothing to count. Rendered whole, with the real composer; the network is a
 * spy on fetch that answers every read with an empty object.
 */

const VERSION = '2026-10-14T09:00:00.000Z';
const NOTICE: NoticeModel = {
    surface: 'direct', state: 'on', from: '2026-10-14', version: VERSION, signals: ['outcomes'],
    noticeUrl: null, marker: `direct@${VERSION}`, optedOut: false,
};
const MESSAGES = [
    { id: 'm1', role: 'user', content: 'Hello' },
    { id: 'm2', role: 'assistant', content: 'Hi.' },
];

stubEmptyFetch();

function renderView(conversation: NonNullable<Parameters<typeof directChatViewProps>[1]>) {
    return renderDirectChatView({
        ...directChatViewProps(MESSAGES, conversation),
        user: { id: 'u1', name: 'Tester', betaFeatures: [] },
        chatSignals: { notice: NOTICE, setCounted: vi.fn(), payloadFor: vi.fn() },
    });
}

describe('DirectChatView: chat signals in a chat shared into a project', () => {
    it('a member who may post sees the line in the composer', async () => {
        renderView({ id: 'c1', shared: true, access: { canPost: true } });
        expect(await screen.findByTestId('chat-signals-line')).toBeTruthy();
        expect(screen.getByTestId('composer-footer')).toBeTruthy();
        expect(screen.queryByTestId('shared-chat-read-only')).toBeNull();
    });

    it('a reader gets the read-only note instead of a composer: no line, nothing to count', async () => {
        renderView({ id: 'c1', readOnly: true, access: { canPost: false } });
        expect(await screen.findByTestId('shared-chat-read-only')).toBeTruthy();
        expect(screen.queryByTestId('chat-signals-line')).toBeNull();
        expect(screen.queryByTestId('composer-footer')).toBeNull();
    });
});
