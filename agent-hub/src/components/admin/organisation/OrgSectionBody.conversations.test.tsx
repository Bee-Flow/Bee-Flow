// The dashboard's Conversations page holds every conversation setting of the organisation:
// how long chats keep their context, and whether rich visuals and MCP apps may show in chat.

import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import OrgSectionBody from './OrgSectionBody';

afterEach(() => vi.unstubAllGlobals());

it('shows the rich visuals switch on the Conversations page', async () => {
    stubRecordingFetch(({ url }) => (url.includes('/api/org-rich-visuals/org7')
        ? jsonResponse({ enabled: false, configured: false })
        : jsonResponse({})));
    render(<OrgSectionBody section="conversations" user={null} orgId="org7" homeOrg />, { wrapper: queryWrapper() });
    expect(await screen.findByRole('switch', { name: /Allow rich visuals in chat/ })).toBeInTheDocument();
});
