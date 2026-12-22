/**
 * The Privacy Shield editor must edit the organisation it was asked to edit.
 *
 * `OrgInfoPanel` embeds this for the org whose settings page is open. Before
 * the fix, the editor took no org id and fell back to `orgs[0].id` from
 * /auth/organizations — and in embedded mode the org picker is hidden, so
 * nothing on screen said which tenant was loaded. A super-admin opening org B's
 * settings therefore read, and on save WROTE, org A's shield.
 *
 * These assert against the URLs actually requested, because that is the only
 * place the bug was ever visible.
 *
 * Moved here from GuardrailsPanel.orgscope.test.jsx when the editor was
 * extracted. Four cases port verbatim. The fifth — "the full admin view
 * defaults to the first org" — is now expressed as the `allowOrgPicker` prop:
 * defaulting is permitted ONLY when a visible picker exists, so the admin can
 * see and change what was chosen.
 */

import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/utils/helpers', () => ({
    API_BASE: '',
    authFetch: vi.fn(),
}));

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));

vi.mock('@/components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ tier: 'enterprise', hasFeature: () => true, hasTier: () => true }),
}));

import { renderWithClient } from '@/test/render';
import { authFetch } from '@/utils/helpers';
import OrgShieldEditor from './OrgShieldEditor';

const ORGS = [
    { id: 'org-alpha', name: 'Alpha BV' },
    { id: 'org-beta', name: 'Beta NV' },
];

const SHIELD = {
    enabled: true,
    collectionIds: ['c1'],
    piiDetectionCategories: ['Email'],
    piiDetectionConfidenceThreshold: 0.7,
    piiDetectionAction: 'block',
    customSensitiveTerms: [],
    toolPiiPolicy: { external: { blockCategories: [] }, internal: { blockCategories: [] } },
};

/** Every URL the component requested, in order. */
let requested = [];

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

beforeEach(() => {
    window.history.replaceState({}, '', '/app/settings/organisation/privacy?tab=settings');
    requested = [];
    authFetch.mockReset();
    authFetch.mockImplementation(async (url) => {
        requested.push(url);
        if (url.includes('/auth/organizations')) return ok(ORGS);
        if (url.includes('/ai/config/chat-models-eu')) return ok({});
        if (url.includes('/ai/config')) return ok({});
        if (url.includes('/api/org-privacy-shield/')) return ok(SHIELD);
        return ok({});
    });
});

/**
 * Requests for an ORGANISATION's shield document — the ones whose org id is
 * the thing under test.
 *
 * `/user/...` is excluded deliberately: the same router also serves
 * `/user/guard-status` (is the PII Guard installed and answering), which is
 * self-scoped, carries no org id, and is fetched on every mount. A filter on
 * the bare prefix picks it up and then "every call names org-beta" fails on a
 * URL that names no org at all.
 */
const shieldCalls = () => requested.filter(u => u.includes('/api/org-privacy-shield/') && !u.includes('/user/'));

async function applyReview() {
    fireEvent.click(await screen.findByRole('button', { name: 'Review changes' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Apply changes' }));
}

describe('OrgShieldEditor org scoping', () => {
    it('keeps unsaved changes on return to the tab and reads a fresh policy on reopening', async () => {
        const { unmount } = renderWithClient(<OrgShieldEditor orgId="org-alpha" />);
        fireEvent.click(await screen.findByRole('switch', { name: 'Scan connected apps' }));
        expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
        const reads = () => shieldCalls().filter(url => url.endsWith('/org-alpha'));
        try {
            await act(async () => { focusManager.setFocused(false); });
            await act(async () => { focusManager.setFocused(true); });
            expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
            expect(reads()).toHaveLength(1);
        } finally {
            focusManager.setFocused(undefined);
        }
        unmount();
        renderWithClient(<OrgShieldEditor orgId="org-alpha" />);
        await screen.findByRole('button', { name: 'Review changes' });
        expect(reads()).toHaveLength(2);
        expect(screen.queryByText('Unsaved changes')).toBeNull();
    });

    it('never sends a late response from a previous organisation to the new one', async () => {
        const writes = [];
        let releaseAlpha;
        let alphaRead;
        const serve = authFetch.getMockImplementation();
        authFetch.mockImplementation(async (url, opts) => {
            if (opts?.method === 'PUT') {
                writes.push([url, JSON.parse(opts.body).piiAllowTerms]);
                return ok({ ok: true, config: JSON.parse(opts.body) });
            }
            if (url.endsWith('/org-alpha')) {
                alphaRead = opts.signal;
                return new Promise(resolve => {
                    releaseAlpha = () => resolve(ok({ ...SHIELD, piiAllowTerms: ['Alpha only'] }));
                });
            }
            if (url.endsWith('/org-beta')) return ok({ ...SHIELD, piiAllowTerms: ['Beta only'] });
            return serve(url, opts);
        });
        const { rerender } = renderWithClient(<OrgShieldEditor orgId="org-alpha" />);
        await waitFor(() => expect(releaseAlpha).toBeDefined());
        rerender(<OrgShieldEditor orgId="org-beta" />);
        const save = await screen.findByRole('button', { name: 'Review changes' });
        await waitFor(() => expect(save).toBeEnabled());
        expect(alphaRead.aborted).toBe(true);
        await act(async () => { releaseAlpha(); });
        await applyReview();
        await waitFor(() => expect(writes).toHaveLength(1));
        expect(writes).toEqual([[expect.stringContaining('/org-beta'), ['Beta only']]]);
    });

    it('does not adopt a save that finished after the picker moved to a different organisation', async () => {
        const onSaved = vi.fn();
        const serve = authFetch.getMockImplementation();
        let release;
        const writes = [];
        authFetch.mockImplementation(async (url, opts) => {
            if (opts?.method === 'PUT') {
                const config = JSON.parse(opts.body);
                writes.push([url, config.piiAllowTerms]);
                if (url.endsWith('/org-alpha')) {
                    return new Promise(resolve => { release = () => resolve(ok({ ok: true, config })); });
                }
                return ok({ ok: true, config });
            }
            if (url.endsWith('/org-alpha')) return ok({ ...SHIELD, piiAllowTerms: ['Alpha only'] });
            if (url.endsWith('/org-beta')) return ok({ ...SHIELD, piiAllowTerms: ['Beta only'] });
            return serve(url, opts);
        });
        renderWithClient(<OrgShieldEditor allowOrgPicker onSaved={onSaved} />);
        await applyReview();
        await waitFor(() => expect(release).toBeDefined());
        fireEvent.change(screen.getByRole('combobox', { name: 'Organisation' }), { target: { value: 'org-beta' } });
        const save = await screen.findByRole('button', { name: 'Review changes' });
        await waitFor(() => expect(save).toBeEnabled());
        await act(async () => { release(); });
        expect(onSaved).not.toHaveBeenCalled();
        await applyReview();
        await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
        expect(writes).toEqual([
            [expect.stringContaining('/org-alpha'), ['Alpha only']],
            [expect.stringContaining('/org-beta'), ['Beta only']],
        ]);
    });

    it('does not turn a deactivated organisation’s status into a writable form', async () => {
        const serve = authFetch.getMockImplementation();
        authFetch.mockImplementation(async (url, opts) => (
            url.endsWith('/org-alpha') ? ok({ enabled: false }) : serve(url, opts)
        ));
        renderWithClient(<OrgShieldEditor orgId="org-alpha" />);
        await screen.findByRole('alert');
        expect(screen.queryByRole('button', { name: 'Review changes' })).toBeNull();
    });

    it('clears the previous form when its pinned organisation disappears', async () => {
        const { rerender } = renderWithClient(<OrgShieldEditor orgId="org-alpha" />);
        await screen.findByRole('button', { name: 'Review changes' });
        rerender(<OrgShieldEditor />);
        expect(screen.queryByRole('button', { name: 'Review changes' })).toBeNull();
    });

    it('loads the organisation it was given, not the first one in the list', async () => {
        renderWithClient(<OrgShieldEditor orgId="org-beta" />);

        await waitFor(() => expect(shieldCalls().length).toBeGreaterThan(0));

        // The regression: any request for org-alpha means the editor guessed.
        expect(shieldCalls().some(u => u.includes('org-alpha'))).toBe(false);
        expect(shieldCalls().every(u => u.includes('org-beta'))).toBe(true);
    });

    it('handles the id arriving after mount (the embedding page resolves it async)', async () => {
        const { rerender } = renderWithClient(<OrgShieldEditor orgId={undefined} />);

        // Nothing may be fetched while the target org is unknown — guessing
        // here is exactly what the bug was.
        expect(requested).toHaveLength(0);
        expect(shieldCalls()).toHaveLength(0);

        rerender(<OrgShieldEditor orgId="org-beta" />);

        await waitFor(() => expect(shieldCalls().length).toBeGreaterThan(0));
        expect(shieldCalls().every(u => u.includes('org-beta'))).toBe(true);
    });

    it('never falls back to another org when no id and no picker are supplied', async () => {
        renderWithClient(<OrgShieldEditor />);

        expect(requested).toHaveLength(0);
        // Give any stray async work a chance to fire before asserting absence.
        await new Promise(r => setTimeout(r, 20));
        expect(shieldCalls()).toHaveLength(0);
    });

    it('defaults to the first org ONLY when a visible picker is allowed', async () => {
        renderWithClient(<OrgShieldEditor allowOrgPicker />);

        await waitFor(() => expect(shieldCalls().length).toBeGreaterThan(0));
        expect(shieldCalls()[0]).toContain('org-alpha');
        // The picker must actually be rendered — that is what makes the
        // default something the admin can see and correct.
        expect(screen.getByRole('combobox', { name: 'Organisation' })).toBeTruthy();
    });

    it('hides the org picker when the org is pinned', async () => {
        renderWithClient(<OrgShieldEditor orgId="org-beta" />);
        await waitFor(() => expect(shieldCalls().length).toBeGreaterThan(0));

        // A picker whose choice the prop immediately overrides is worse than none.
        expect(screen.queryByRole('combobox', { name: 'Organisation' })).toBeNull();
    });

    it('an explicit orgId still wins when a picker is also allowed', async () => {
        renderWithClient(<OrgShieldEditor orgId="org-beta" allowOrgPicker />);

        await waitFor(() => expect(shieldCalls().length).toBeGreaterThan(0));
        expect(shieldCalls().every(u => u.includes('org-beta'))).toBe(true);
        expect(screen.queryByRole('combobox', { name: 'Organisation' })).toBeNull();
    });
});
