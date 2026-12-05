/**
 * A file of a chat on its own screen: the PDF rendition (ready, on its way, not
 * available here), the file itself, the versions, and restoring an older one.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { fetchPdfPreview } from '@/core/api/previewFile';
import { shareLocalFile, shareServerFile } from '@/core/api/shareFile';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { ChatFileScreen } from './ChatFileScreen';

jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter());
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/previewFile', () => ({ fetchPdfPreview: jest.fn() }));
jest.mock('@/core/api/shareFile', () => ({ shareLocalFile: jest.fn(), shareServerFile: jest.fn() }));

const K = (n: string) => `users/u1/chat/${n}`;
const CHAT = {
    id: 'c1',
    title: 'Letter',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-03T10:00:00Z',
    knowledgeBaseIds: [],
    messages: [
        { id: 'm1', role: 'user', content: 'Here', attachments: [{ name: 'Letter.docx', storageKey: K('Letter.docx') }] },
        { id: 'm2', role: 'assistant', content: 'Done', files: [{ name: 'Letter.docx', url: `/api/storage/file/${encodeURIComponent(K('Letter-2.docx'))}`, officeOf: { name: 'Letter.docx', version: 2, storageKey: K('Letter-2.docx') } }] },
    ],
};

beforeEach(() => {
    jest.mocked(api.get).mockReset().mockResolvedValue(CHAT);
    jest.mocked(api.post).mockReset();
    jest.mocked(fetchPdfPreview).mockReset().mockResolvedValue({ kind: 'ready', uri: 'file:///cache/session/letter.pdf' });
    jest.mocked(shareLocalFile).mockReset().mockResolvedValue(undefined);
    jest.mocked(shareServerFile).mockReset().mockResolvedValue('file:///cache/x');
});

it('shows the newest version and opens its PDF in the phone’s viewer', async () => {
    await renderScreen(<ChatFileScreen id="c1" name="Letter.docx" />);
    expect(await screen.findByText('Version 2 of 2')).toBeTruthy();
    expect(fetchPdfPreview).toHaveBeenCalledWith(K('Letter-2.docx'), 'Letter.docx', expect.anything());
    await fireEvent.press(await screen.findByText('Open the preview'));
    expect(shareLocalFile).toHaveBeenCalledWith('file:///cache/session/letter.pdf', 'Letter.pdf', 'application/pdf');
    expect(screen.queryByText('Restore this version')).toBeNull();
});

it('says the preview is being made while the server is still on it', async () => {
    jest.mocked(fetchPdfPreview).mockResolvedValue({ kind: 'waiting', retryAfterMs: 60_000 });
    await renderScreen(<ChatFileScreen id="c1" name="Letter.docx" />);
    expect(await screen.findByText('Still preparing…')).toBeTruthy();
});

it('says in plain words that no preview can be made here, and still offers the file', async () => {
    jest.mocked(fetchPdfPreview).mockResolvedValue({ kind: 'unavailable' });
    await renderScreen(<ChatFileScreen id="c1" name="Letter.docx" />);
    expect(await screen.findByText('No preview for this file here. You can still share or save the file itself.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Share or save…'));
    await waitFor(() => expect(shareServerFile).toHaveBeenCalledWith(`/api/storage/file/${K('Letter-2.docx')}?name=Letter.docx`, 'Letter.docx', undefined));
});

it('restores an older version as the newest and says which one it became', async () => {
    jest.mocked(api.post).mockResolvedValue({ card: { officeOf: { version: 3 } }, message: {} });
    await renderScreen(<ChatFileScreen id="c1" name="Letter.docx" version={1} />);
    expect(await screen.findByText('You are looking at version 1.')).toBeTruthy();
    expect(jest.mocked(shareServerFile)).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Restore this version'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/file-previews/restore', { file: K('Letter.docx'), conversationId: 'c1' }));
    expect(await screen.findByText('Version 1 restored as version 3.')).toBeTruthy();
});

it('moves to another version when one is tapped, and names a saved older version by its number', async () => {
    await renderScreen(<ChatFileScreen id="c1" name="Letter.docx" />);
    await fireEvent.press(await screen.findByTestId('file-version-1'));
    expect(await screen.findByText('Version 1 of 2')).toBeTruthy();
    await fireEvent.press(screen.getByText('Share or save…'));
    await waitFor(() => expect(shareServerFile).toHaveBeenCalledWith(expect.stringContaining('name=Letter+%28version+1%29.docx'), 'Letter (version 1).docx', undefined));
});

it('says so when the file is not in the chat', async () => {
    await renderScreen(<ChatFileScreen id="c1" name="Gone.docx" />);
    expect(await screen.findByText('This file is not in the chat any more')).toBeTruthy();
});
