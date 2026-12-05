/**
 * A library file against canned answers: its versions, Open handing the
 * converter's PDF (asked again while it is being made) to the share sheet, a
 * restore by whoever may change it, and "Ask Bee" opening the chat the server
 * put the file into.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import React from 'react';

import { api } from '@/core/api/client';
import { downloadToCache } from '@/core/api/downloadFile';
import { shareServerFile } from '@/core/api/shareFile';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { LibraryFileScreen } from './LibraryFileScreen';

jest.setTimeout(30_000);

const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter(() => mockPush));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/shareFile', () => ({ shareServerFile: jest.fn(async () => 'file:///cache/x') }));
jest.mock('@/core/api/downloadFile', () => ({ ...jest.requireActual('@/core/api/downloadFile'), downloadToCache: jest.fn() }));
jest.mock('@/core/auth/AuthProvider', () => ({ useCurrentUser: () => ({ id: 'me' }) }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

const VIEW = {
    document: { id: 'f1', name: 'Contract.docx', projectId: null, file: { format: 'docx', family: 'word', version: 2, size: 2048 } },
    versions: [
        { version: 1, format: 'docx', size: 1000, by: 'upload', createdAt: '2026-11-01T10:00:00Z', storageKey: 'users/me/library/f1/1.docx' },
        { version: 2, format: 'docx', size: 2048, by: 'edit', createdAt: '2026-11-02T10:00:00Z', storageKey: 'users/me/library/f1/2.docx' },
    ],
    canEdit: true,
};

const get = api.get as jest.Mock;
const post = api.post as jest.Mock;
const download = downloadToCache as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    get.mockResolvedValue(VIEW);
    post.mockResolvedValue({ conversationId: 'c9' });
});

describe('LibraryFileScreen', () => {
    it('lists the versions newest first, with how each came to be', async () => {
        await renderScreen(<LibraryFileScreen documentId="f1" />);
        expect(await screen.findByText('Contract.docx')).toBeTruthy();
        expect(screen.getByText('Made by Bee')).toBeTruthy();
        expect(screen.getByText('Added')).toBeTruthy();
        expect(screen.getByText('Newest')).toBeTruthy();
        expect(get).toHaveBeenCalledWith('/api/studio-documents/f1/file', expect.anything());
    });

    it('opens the converter’s PDF, asking again while it is being made', async () => {
        download.mockResolvedValueOnce({ uri: 'file:///wait', contentType: 'application/json' }).mockResolvedValueOnce({ uri: 'file:///c.pdf', contentType: 'application/pdf' });
        await renderScreen(<LibraryFileScreen documentId="f1" />);
        fireEvent.press(await screen.findByText('Open'));
        await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///c.pdf', expect.objectContaining({ mimeType: 'application/pdf' })));
        expect(download.mock.calls[0]?.[0]).toBe('/api/file-previews?file=users%2Fme%2Flibrary%2Ff1%2F2.docx&part=pdf');
        expect(download).toHaveBeenCalledTimes(2);
    });

    it('hands the file itself on when the server has no converter', async () => {
        const { ApiError } = jest.requireActual('@/core/api/client');
        download.mockRejectedValueOnce(new ApiError('no renderer', { status: 503 }));
        await renderScreen(<LibraryFileScreen documentId="f1" />);
        fireEvent.press(await screen.findByText('Open'));
        await waitFor(() => expect(shareServerFile).toHaveBeenCalledWith('/api/studio-documents/f1/file/download?version=2', 'Contract.docx', expect.stringContaining('wordprocessingml')));
    });

    it('restores an older version as the newest', async () => {
        post.mockResolvedValueOnce({ document: VIEW.document, version: 3 });
        await renderScreen(<LibraryFileScreen documentId="f1" />);
        fireEvent.press(await screen.findByTestId('file-version-1'));
        fireEvent.press(await screen.findByText('Restore this version'));
        await waitFor(() => expect(post).toHaveBeenCalledWith('/api/studio-documents/f1/file/restore', { version: 1 }));
    });

    it('asks Bee in the chat the server put the file into', async () => {
        await renderScreen(<LibraryFileScreen documentId="f1" />);
        fireEvent.press(await screen.findByLabelText('More actions'));
        fireEvent.press(await screen.findByText('Ask Bee about this'));
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/chat/c9'));
        expect(post).toHaveBeenCalledWith('/api/studio-documents/f1/file/chat', {});
    });
});
