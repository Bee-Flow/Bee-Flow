/** A Bee Flow sheet on the phone: read-only, downloaded as Excel, and asked about in a chat beside it. */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { shareServerFile } from '@/core/api/shareFile';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { SpreadsheetScreen } from './SpreadsheetScreen';

const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter(() => mockPush));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/shareFile', () => ({ shareServerFile: jest.fn(async () => 'file:///x') }));

beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockResolvedValue({ document: { id: 's1', name: 'Budget', docType: 'spreadsheet', kind: 'document', settings: {}, contract: {} } });
});

describe('SpreadsheetScreen', () => {
    it('downloads the sheet as Excel and asks Bee about it', async () => {
        await renderScreen(<SpreadsheetScreen documentId="s1" />);
        fireEvent.press(await screen.findByText('Download as Excel'));
        await waitFor(() => expect(shareServerFile).toHaveBeenCalledWith('/api/studio-documents/s1/sheet.xlsx', 'Budget.xlsx', expect.stringContaining('spreadsheetml')));
        fireEvent.press(screen.getByText('Ask Bee about this'));
        expect(mockPush).toHaveBeenCalledWith('/chat/new?doc=s1');
    });
});
