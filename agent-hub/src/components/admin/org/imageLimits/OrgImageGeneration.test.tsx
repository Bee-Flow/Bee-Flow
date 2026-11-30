// Image generation in one place: the models members may use and the
// organisation's default limit; group and person fields show the limit they
// fall back to instead of "Not set".

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import OrgImageLimitsSection from './OrgImageLimitsSection';
import ImageLimitsEditor from './ImageLimitsEditor';
import { AdminOrgProvider, type AdminOrgChoice } from '@/components/admin/dashboard/useAdminOrg';
import { renderWithClient } from '@/test/render';
import { setDemoTransport } from '@/utils/helpers';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let writes: Array<{ url: string; body: unknown }>;
const generation = {
    orgId: 'org1',
    models: [
        { key: 'fast', label: 'Fast', provider: 'google', allowed: true },
        { key: 'quality', label: 'Quality', provider: 'google', allowed: true },
    ],
    restricted: false,
    orgLimits: { day: 50 },
};

beforeEach(() => {
    writes = [];
    setDemoTransport(async (url: unknown, init: RequestInit = {}) => {
        const path = String(url);
        const method = init.method || 'GET';
        if (method === 'PUT') {
            writes.push({ url: path, body: JSON.parse(String(init.body)) });
            return json({ ...generation, models: generation.models.map((m) => ({ ...m, allowed: m.key === 'fast' })), restricted: true });
        }
        if (path.includes('/ai/config/org-image-generation')) return json(generation);
        if (path.endsWith('/integration-availability')) return json({ orgId: 'org1', homeOrg: true, degraded: false, families: { imageGen: { serverConfigured: true, inCeiling: true, available: true } }, integrations: {} });
        if (path.endsWith('/auth/organizations')) return json([{ id: 'org1', name: 'Acme', imageLimits: { day: 50 } }]);
        if (path.endsWith('/auth/groups')) return json([]);
        return json({}, 404);
    });
});
afterEach(() => { setDemoTransport(null); });

const choice: AdminOrgChoice = {
    isPlatformAdmin: false, orgId: 'org1', orgName: 'Acme', organizations: [], organizationsLoaded: true, pending: false,
    homeOrganization: { id: 'org1', name: 'Acme' }, setOrgId: () => {},
};

describe('Image generation in the organisation admin', () => {
    it('is one section: the models members may use, and the default limit', async () => {
        renderWithClient(<AdminOrgProvider value={choice}><OrgImageLimitsSection orgId="org1" /></AdminOrgProvider>);
        expect(await screen.findByRole('heading', { name: 'Image generation' })).toBeInTheDocument();
        expect(await screen.findByRole('checkbox', { name: 'Fast' })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Quality' })).toBeChecked();
        expect(await screen.findByLabelText('Per 24 hours')).toBeInTheDocument();
    });

    it('an admin unticks the expensive model and saves by key', async () => {
        const user = userEvent.setup();
        renderWithClient(<AdminOrgProvider value={choice}><OrgImageLimitsSection orgId="org1" /></AdminOrgProvider>);
        await user.click(await screen.findByRole('checkbox', { name: 'Quality' }));
        await user.click(screen.getByRole('button', { name: 'Save models' }));
        await waitFor(() => expect(writes).toHaveLength(1));
        expect(writes[0].url).toMatch(/\/ai\/config\/org-image-generation$/);
        expect(writes[0].body).toEqual({ orgId: 'org1', allowedModels: ['fast'] });
    });

    it('a group or person field shows the organisation limit it falls back to', async () => {
        renderWithClient(
            <AdminOrgProvider value={choice}>
                <ImageLimitsEditor value={null} label="Image limits per member" onSave={async () => true} />
            </AdminOrgProvider>,
        );
        await waitFor(() => expect(screen.getByLabelText('Per 24 hours')).toHaveAttribute('placeholder', 'Organisation: 50'));
        expect(screen.getByLabelText('Per hour')).toHaveAttribute('placeholder', 'Not set');
    });
});
