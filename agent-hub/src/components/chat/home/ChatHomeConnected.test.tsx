import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { renderWithClient } from '@/test/render';
import ChatHomeConnected from './ChatHomeConnected';

afterEach(() => { vi.unstubAllGlobals(); });

function home(documents: unknown[]) {
    stubRecordingFetch(({ url }) => (url.includes('/api/studio-documents') ? jsonResponse({ documents }) : jsonResponse({})));
    renderWithClient(<ChatHomeConnected onChip={vi.fn()}><div /></ChatHomeConnected>);
}

describe('ChatHomeConnected: the template chip', () => {
    it('is not shown while the person has no template to fill in', async () => {
        home([]);
        await screen.findByTestId('starter-chip-document');
        await vi.waitFor(() => expect(screen.queryByTestId('starter-chip-template')).toBeNull());
    });

    it('is shown once there is a template', async () => {
        home([{ id: 't1', name: 'Engagement letter', docType: 'letter' }]);
        expect(await screen.findByTestId('starter-chip-template')).toBeInTheDocument();
    });
});
