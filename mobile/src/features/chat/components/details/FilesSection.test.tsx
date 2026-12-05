/** The chat's own file list: what each file is, how many versions it has, and which ones open. */

import { fireEvent, screen } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import React from 'react';

import { renderScreen } from '@/shared/testing/renderWithProviders';

import { FilesSection } from './FilesSection';

jest.mock('expo-router', () => ({ ...jest.requireActual('@/shared/testing/screenMocks').expoRouter(), useRouter: jest.fn() }));

const K = (n: string) => `users/u1/chat/${n}`;
const CHAT = {
    id: 'c1',
    title: 'Letter',
    created_at: '',
    updated_at: '',
    knowledgeBaseIds: [],
    messages: [
        { id: 'm1', role: 'user' as const, content: '', attachments: [{ name: 'Letter.docx', storageKey: K('Letter.docx') }, { name: 'notes.txt', url: `/api/storage/file/${encodeURIComponent(K('notes.txt'))}` }] },
        { id: 'm2', role: 'assistant' as const, content: '', files: [{ name: 'Letter.docx', url: `/api/storage/file/${encodeURIComponent(K('Letter-2.docx'))}`, officeOf: { name: 'Letter.docx', version: 2, storageKey: K('Letter-2.docx') } }] },
    ],
};

it('lists the files with their versions and opens one that can be shown', async () => {
    const push = jest.fn();
    jest.mocked(useRouter).mockReturnValue({ push } as never);
    await renderScreen(<FilesSection conversation={CHAT} />);
    expect(screen.getByText('Files in this chat')).toBeTruthy();
    expect(screen.getByText('Added by you · 2 versions')).toBeTruthy();
    await fireEvent.press(screen.getByText('Letter.docx'));
    expect(push).toHaveBeenCalledWith({ pathname: '/chat/[id]/file', params: { id: 'c1', name: 'Letter.docx' } });
    await fireEvent.press(screen.getByText('notes.txt'));
    expect(push).toHaveBeenCalledTimes(1);
});

it('is not there when the chat has no files', async () => {
    await renderScreen(<FilesSection conversation={{ ...CHAT, messages: [{ id: 'm', role: 'user', content: 'hi' }] }} />);
    expect(screen.queryByText('Files in this chat')).toBeNull();
});
