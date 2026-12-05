/**
 * Connected folders against canned answers: the connections (a locked one
 * cannot be opened), a folder's level with sub-folders going a level deeper,
 * a Word file opened as the converter's PDF, and a server without the
 * feature showing the empty state.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import React from 'react';

import { ApiError, api } from '@/core/api/client';
import { downloadToCache } from '@/core/api/downloadFile';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { DriveFolderScreen } from './DriveFolderScreen';
import { DriveFoldersScreen } from './DriveFoldersScreen';

jest.setTimeout(30_000);

const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter(() => mockPush));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/shareFile', () => ({ shareServerFile: jest.fn(async () => 'file:///cache/x') }));
jest.mock('@/core/api/downloadFile', () => ({ ...jest.requireActual('@/core/api/downloadFile'), downloadToCache: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));

const get = api.get as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    get.mockImplementation((path: string) => {
        if (path === '/api/drive-connections')
            return Promise.resolve({
                connections: [
                    { id: 'k1', provider: 'onedrive', label: 'Team share', locked: false, status: 'ok' },
                    { id: 'k2', provider: 'nextcloud', label: null, locked: true, status: 'ok' },
                ],
            });
        if (path === '/api/drive-connections/k1/items')
            return Promise.resolve({
                items: [
                    { name: 'Clients', type: 'folder', ref: 'r-clients' },
                    { name: 'Offer.docx', type: 'file', ref: 'r-offer', format: 'docx', size: 2048, canOpen: true },
                ],
                nextPage: null,
            });
        return Promise.reject(new Error(`unexpected ${path}`));
    });
});

describe('DriveFoldersScreen', () => {
    it('lists the connections and opens a readable one', async () => {
        await renderScreen(<DriveFoldersScreen />);
        fireEvent.press(await screen.findByText('Team share'));
        expect(mockPush).toHaveBeenCalledWith({ pathname: '/documents/folders/[id]', params: { id: 'k1', name: 'Team share' } });
        expect(screen.getByText('Nextcloud · Not available now')).toBeTruthy();
    });

    it('shows the empty state when the server has no connected folders', async () => {
        get.mockRejectedValue(new ApiError('Not found', { status: 404 }));
        await renderScreen(<DriveFoldersScreen />);
        expect(await screen.findByText('No connected folders')).toBeTruthy();
    });
});

describe('DriveFolderScreen', () => {
    it('goes a level deeper and opens a Word file as its PDF', async () => {
        (downloadToCache as jest.Mock).mockResolvedValue({ uri: 'file:///cache/Offer.pdf', contentType: 'application/pdf' });
        await renderScreen(<DriveFolderScreen connectionId="k1" name="Team share" />);
        fireEvent.press(await screen.findByText('Clients'));
        expect(mockPush).toHaveBeenCalledWith({ pathname: '/documents/folders/[id]', params: { id: 'k1', parent: 'r-clients', name: 'Clients' } });
        fireEvent.press(screen.getByText('Offer.docx'));
        await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/Offer.pdf', expect.objectContaining({ mimeType: 'application/pdf' })));
        expect((downloadToCache as jest.Mock).mock.calls[0]?.[0]).toBe('/api/drive-connections/k1/preview?item=r-offer&part=pdf');
    });
});
