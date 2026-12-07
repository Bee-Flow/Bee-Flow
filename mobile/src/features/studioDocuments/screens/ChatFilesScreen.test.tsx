/**
 * Files from my chats against canned answers: a file line listed once with
 * its versions, keeping it in Documents (a project chat's in its project; no
 * keep where the server cannot), going back to its chat, and the next older
 * window on request.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { ChatFilesScreen } from './ChatFilesScreen';

jest.setTimeout(30_000);

const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter(() => mockPush));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/shareFile', () => ({ shareServerFile: jest.fn(async () => 'file:///cache/x') }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));

const NEWER = {
    conversations: [
        {
            id: 'c1',
            kind: 'direct',
            title: 'Q3 plan',
            messages: [
                { role: 'user', timestamp: '2026-11-01T10:00:00Z', attachments: [{ name: 'Plan.docx', url: '/api/storage/file/users/me/chat/1.docx' }] },
                {
                    role: 'assistant',
                    timestamp: '2026-11-02T10:00:00Z',
                    files: [{ name: 'Plan.docx', url: '/api/storage/file/users/me/chat/2.docx', officeOf: { name: 'Plan.docx', version: 2, line: 'Plan.docx' } }],
                },
            ],
        },
    ],
    more: true,
    before: '2026-10-01T00:00:00Z',
};
const OLDER = {
    conversations: [{ id: 'c0', kind: 'agent', agentId: 'a1', title: 'Old', messages: [{ role: 'user', attachments: [{ name: 'Budget.xlsx', url: '/x.xlsx' }] }] }],
    more: false,
    before: null,
};

const get = api.get as jest.Mock;
const post = api.post as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    get.mockImplementation((_path: string, opts?: { query?: { before?: string } }) => Promise.resolve(opts?.query?.before ? OLDER : NEWER));
    post.mockResolvedValue({ document: { id: 'd1' }, alreadyInDocuments: false });
});

describe('ChatFilesScreen', () => {
    it('lists a file once with its versions and keeps it in Documents', async () => {
        await renderScreen(<ChatFilesScreen />);
        expect(await screen.findByText('Plan.docx')).toBeTruthy();
        expect(screen.getByText(/2 versions/)).toBeTruthy();
        fireEvent.press(screen.getByText('Plan.docx'));
        fireEvent.press(await screen.findByText('Keep in Documents'));
        await waitFor(() => expect(post).toHaveBeenCalledWith('/api/studio-documents/files/from-chat', { conversationId: 'c1', name: 'Plan.docx' }));
    });

    it("keeps a project chat's file in that project", async () => {
        const inProject = { ...NEWER, conversations: [{ ...NEWER.conversations[0], projectId: 'p1' }], more: false };
        get.mockResolvedValue(inProject);
        await renderScreen(<ChatFilesScreen />);
        fireEvent.press(await screen.findByText('Plan.docx'));
        expect(screen.queryByText('Keep in Documents')).toBeNull();
        fireEvent.press(await screen.findByText('Save to the project'));
        await waitFor(() =>
            expect(post).toHaveBeenCalledWith('/api/studio-documents/files/from-chat', { conversationId: 'c1', name: 'Plan.docx', projectId: 'p1' }),
        );
        expect(await screen.findByText('"Plan.docx" is in the project\'s Library.')).toBeTruthy();
    });

    it('offers no keep for a picture or for a file of an agent chat, which the server cannot keep', async () => {
        get.mockResolvedValue({
            conversations: [
                {
                    id: 'c2',
                    kind: 'direct',
                    title: 'Charts',
                    messages: [{ role: 'assistant', images: [{ url: '/api/storage/file/users/me/img/1.png', filename: 'chart.png' }] }],
                },
                { id: 'c3', kind: 'agent', agentId: 'a1', title: 'Agent', messages: [{ role: 'user', attachments: [{ name: 'Budget.xlsx', url: '/x.xlsx' }] }] },
            ],
            more: false,
            before: null,
        });
        await renderScreen(<ChatFilesScreen />);
        fireEvent.press(await screen.findByText('chart.png'));
        expect(await screen.findByText('Go to the chat')).toBeTruthy();
        expect(screen.queryByText('Keep in Documents')).toBeNull();
        fireEvent.press(screen.getByText('Budget.xlsx'));
        expect(await screen.findByText('Go to the chat')).toBeTruthy();
        expect(screen.queryByText('Keep in Documents')).toBeNull();
        expect(screen.queryByText('Save to the project')).toBeNull();
    });

    it('goes back to the chat, and shows older chats on request', async () => {
        await renderScreen(<ChatFilesScreen />);
        fireEvent.press(await screen.findByText('Plan.docx'));
        fireEvent.press(await screen.findByText('Go to the chat'));
        expect(mockPush).toHaveBeenCalledWith('/chat/c1');
        fireEvent.press(screen.getByText('Also show files from older chats'));
        expect(await screen.findByText('Budget.xlsx')).toBeTruthy();
        expect(get).toHaveBeenLastCalledWith('/api/me/files', expect.objectContaining({ query: { before: '2026-10-01T00:00:00Z' } }));
    });
});
