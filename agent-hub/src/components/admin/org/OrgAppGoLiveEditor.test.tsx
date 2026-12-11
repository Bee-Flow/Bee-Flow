// The organisation's minimum check of apps: no minimum until an admin picks one, saved at once.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import OrgAppGoLiveEditor from './OrgAppGoLiveEditor';

afterEach(() => vi.unstubAllGlobals());

it('shows no minimum, saves the word an admin picks, and says so when the save is refused', async () => {
    let refuse = false;
    const calls = stubRecordingFetch(({ method, url, body }) => {
        if (!url.includes('/api/org-app-golive/org7')) return jsonResponse({ error: 'Not found' }, 404);
        if (method !== 'PUT') return jsonResponse({ minimum: null, updatedAt: null, updatedBy: null });
        return refuse ? jsonResponse({ error: 'Only an admin of this organisation sets the minimum.' }, 403) : jsonResponse({ ...(body as object), updatedAt: 'now', updatedBy: 'ada' });
    });
    render(<OrgAppGoLiveEditor orgId="org7" />, { wrapper: queryWrapper() });
    const select = await screen.findByRole('combobox', { name: /Check before publishing apps/ });
    expect(select).toHaveValue('');
    await userEvent.selectOptions(select, 'warn');
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([{ minimum: 'warn' }]));
    refuse = true;
    await userEvent.selectOptions(select, 'block');
    expect(await screen.findByRole('alert')).toHaveTextContent('Only an admin');
});
