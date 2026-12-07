/**
 * The agent chat's composer asks in the web's words, through the web's key:
 * "Message {name}...", so a translated catalogue reaches the phone too.
 */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import type { SseFrame } from '@/core/api/sse';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { AgentChat } from './AgentChat';
import type { Agent } from '../model/types';

jest.setTimeout(30_000);

jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter());
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
// Pulled in through the chat feature's index; ESM jest cannot load.
jest.mock('@/shared/markdown/Markdown', () => ({ Markdown: () => null }));

const mockStreamSse = jest.fn();
jest.mock('@/core/api/sse', () => ({ streamSse: (...args: unknown[]) => mockStreamSse(...args) }));

const AGENT = {
    id: 'a1',
    name: 'Inkoopassistent',
    description: null,
    avatar: null,
    model: null,
    owner_id: 'u1',
    is_published: true,
    starter_prompts: null,
} as Agent;

beforeEach(() => {
    (api.get as jest.Mock).mockResolvedValue(null);
    mockStreamSse.mockReset();
});

/** A turn the server answers with an error frame, and the report sheet of its error card opened. */
async function reportFailedTurn() {
    mockStreamSse.mockImplementation(async function* (): AsyncGenerator<SseFrame> {
        yield { event: 'error', data: { error: 'boom' } };
    });
    await fireEvent.changeText(await screen.findByLabelText('Chat message'), 'Hello');
    await fireEvent.press(screen.getByLabelText('Send message'));
    await fireEvent.press(await screen.findByText('Report to my administrator'));
    await screen.findByText('Send to my administrator');
}

it("asks in the web's words, with the agent's name", async () => {
    await renderScreen(<AgentChat agent={AGENT} conversationId={null} onConversationId={jest.fn()} />);
    expect(await screen.findByPlaceholderText('Message Inkoopassistent...')).toBeTruthy();
});

it('offers to add the conversation to a report of a failed turn', async () => {
    await renderScreen(<AgentChat agent={AGENT} conversationId={null} onConversationId={jest.fn()} />);
    await reportFailedTurn();
    expect(screen.getByText('Add this conversation')).toBeTruthy();
});

describe('an incognito agent chat', () => {
    it('is chosen before the first message and says what that means', async () => {
        await renderScreen(<AgentChat agent={AGENT} conversationId={null} onConversationId={jest.fn()} />);
        expect(screen.queryByText('Not saved, no memory, and it ends when you leave this chat.')).toBeNull();
        await fireEvent.press(await screen.findByText('Incognito chat'));
        expect(await screen.findByText('Not saved, no memory, and it ends when you leave this chat.')).toBeTruthy();
    });

    it('never offers to add its conversation to a report', async () => {
        await renderScreen(<AgentChat agent={AGENT} conversationId={null} onConversationId={jest.fn()} />);
        await fireEvent.press(await screen.findByText('Incognito chat'));
        await reportFailedTurn();
        expect(screen.queryByText('Add this conversation')).toBeNull();
    });

    it('cannot be switched on for a conversation that exists', async () => {
        await renderScreen(<AgentChat agent={AGENT} conversationId="c1" onConversationId={jest.fn()} />);
        await screen.findByPlaceholderText('Message Inkoopassistent...');
        expect(screen.queryByText('Incognito chat')).toBeNull();
    });
});
