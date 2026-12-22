// Both the activity preview and its detail view belong to the displayed organisation.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OrgGuardrails from './OrgGuardrails';
import LicenseContext from '@/components/licensing/LicenseContext';
import { renderWithClient } from '@/test/render';

type LicenseValue = React.ComponentProps<typeof LicenseContext.Provider>['value'];

const SHIELD = {
    enabled: true,
    capabilities: { advanced_usage_monitoring: true },
    collectionIds: [],
    piiDetectionCategories: ['Email'],
    piiDetectionConfidenceThreshold: 0.7,
    piiDetectionAction: 'block',
    customSensitiveTerms: [],
    toolPiiPolicy: { external: { blockCategories: [] }, internal: { blockCategories: [] } },
};

let requested: string[];

beforeEach(() => {
    requested = [];
    window.history.replaceState({}, '', '/app/admin/security/guardrails');
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
        requested.push(String(url));
        const path = String(url);
        let body: unknown = {};
        if (path.includes('/api/org-privacy-shield/')) body = SHIELD;
        else if (path.includes('/auth/organizations')) body = [{ id: 'org-9', name: 'Nine' }, { id: 'org-1', name: 'One' }];
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
});

function renderShield(props: React.ComponentProps<typeof OrgGuardrails>) {
    const license = { tier: 'enterprise', hasFeature: () => true, hasTier: () => true } as unknown as LicenseValue;
    return renderWithClient(<LicenseContext.Provider value={license}><OrgGuardrails {...props} /></LicenseContext.Provider>);
}

const usageCalls = () => requested.filter(u => u.includes('/api/usage/guardrails/overview'));
const activityButton = { name: 'View activity' };

async function openActivity() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', activityButton));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('tab')).toBe('activity'));
    await waitFor(() => expect(usageCalls().length).toBeGreaterThan(0));
}

describe('OrgGuardrails activity', () => {
    it('reads the organisation admin’s own activity without naming an organisation', async () => {
        renderShield({ orgId: 'org-1' });
        await openActivity();
        expect(usageCalls().every(u => !u.includes('orgId='))).toBe(true);
    });

    it('reads the chosen organisation for a platform admin', async () => {
        renderShield({ orgId: 'org-9', activityOrgId: 'org-9', allowOrgPicker: true });
        await openActivity();
        expect(usageCalls().every(u => u.includes('orgId=org-9'))).toBe(true);
        expect(requested.some(u => u.includes('/api/org-privacy-shield/org-9'))).toBe(true);
    });

    it('makes no activity request while the platform admin still has to pick an organisation', async () => {
        renderShield({ orgId: null, allowOrgPicker: true });
        await waitFor(() => expect(requested.some(u => u.includes('/auth/organizations'))).toBe(true));
        expect(screen.queryByRole('button', activityButton)).not.toBeInTheDocument();
        expect(usageCalls()).toHaveLength(0);
    });

    it('cannot request activity from an organisation other than the chosen one', async () => {
        renderShield({ orgId: 'org-1', activityOrgId: 'org-9', allowOrgPicker: true });
        await screen.findByRole('button', { name: 'Manage settings' });
        expect(screen.queryByRole('button', activityButton)).not.toBeInTheDocument();
        expect(requested.filter(url => url.includes('/api/usage/'))).toHaveLength(0);
    });
});
