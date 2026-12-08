import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import SideWebpagePanel from './SideWebpagePanel';

// A webpage beside the chat: its maker can go on to change it, which is done in Studio (Apps only opens a page).

const BUNDLE = { webpage: { id: 'w1', name: 'Launch', userId: 'u1' }, files: { html: '<p>Hi</p>', css: '', js: '' }, extraFiles: [] };

afterEach(() => { vi.unstubAllGlobals(); });

describe('SideWebpagePanel', () => {
    it('sends its maker to Studio to change it', async () => {
        stubRecordingFetch(({ url }) => (url.endsWith('/api/webpages/w1') ? jsonResponse(BUNDLE) : jsonResponse({})));
        const onNavigate = vi.fn();
        render(withQueryClient(<SideWebpagePanel webpageId="w1" onClose={vi.fn()} user={{ id: 'u1' }} onNavigate={onNavigate} />));
        await userEvent.click(await screen.findByTestId('side-webpage-edit'));
        expect(onNavigate).toHaveBeenCalledWith('studio/webpages/w1');
    });

    it('offers no change to someone else', async () => {
        stubRecordingFetch(({ url }) => (url.endsWith('/api/webpages/w1') ? jsonResponse(BUNDLE) : jsonResponse({})));
        render(withQueryClient(<SideWebpagePanel webpageId="w1" onClose={vi.fn()} user={{ id: 'u2' }} onNavigate={vi.fn()} />));
        expect(await screen.findByText('Launch')).toBeInTheDocument();
        expect(screen.queryByTestId('side-webpage-edit')).toBeNull();
    });
});
