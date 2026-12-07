// The organisation's switch "rich visuals in chat": off by default, saved at once, a refused save said plainly.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import OrgRichVisualsEditor from './OrgRichVisualsEditor';

afterEach(() => vi.unstubAllGlobals());

function serve(putStatus = 200) {
    return stubRecordingFetch(({ method, url, body }) => {
        if (!url.includes('/api/org-rich-visuals/org7')) return jsonResponse({ error: 'Not found' }, 404);
        if (method !== 'PUT') return jsonResponse({ enabled: false, configured: false });
        return putStatus === 200
            ? jsonResponse({ ...(body as object), configured: true })
            : jsonResponse({ error: 'Forbidden', code: 'not_org_admin' }, putStatus);
    });
}

const renderEditor = () => render(<OrgRichVisualsEditor orgId="org7" />, { wrapper: queryWrapper() });
const toggle = () => screen.findByRole('switch', { name: /Allow rich visuals in chat/ });

it('is off until an admin switches it on, and saves at once', async () => {
    const calls = serve();
    renderEditor();
    const box = await toggle();
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await waitFor(() => expect(calls.filter(c => c.method === 'PUT').map(c => c.body)).toEqual([{ enabled: true }]));
    await waitFor(() => expect(box).toBeChecked());
});

it('says only an admin can change it when the save is refused', async () => {
    serve(403);
    renderEditor();
    await userEvent.click(await toggle());
    expect(await screen.findByRole('alert')).toHaveTextContent('Only an admin of this organisation can change this.');
});
