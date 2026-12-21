// The org form's Save button lives in OrganisationSection's save bar, but the
// save itself is OrgInfoPanel's handleSave, handed up through onStateChange.
// That hand-over only re-ran when hasChanges/saving/message changed, so the
// bar kept the handleSave of the first edit: it saved the form as it stood
// after the first keystroke and still said "Changes saved". These tests mount
// the real pair and read the PUT body.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { ContextType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AllowedDomainsEditor } from './orgInfo/orgInfoShared';
import LicenseContext from '@/components/licensing/LicenseContext';
import { useTranslation } from '@/hooks/useTranslation';
import OrganisationSection from '@/pages/settings/OrganisationSection';
import AdminPage from '@/components/admin/dashboard/AdminPage';
import { withQueryClient } from '@/test/render';
import OrgInfoPanel from './OrgInfoPanel';

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('@/utils/helpers', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    API_BASE: '',
    authFetch: fetchMock,
}));

const respond = (status: number, body: unknown) => ({
    ok: status < 400, status, json: async () => body,
});

const ORG = { id: 'org1', name: 'Old BV', tagline: '', allowedDomains: [] };
const USER = { id: 'u1', organizationId: 'org1', permissions: ['org_admin'], featureFlags: { deploymentMode: 'self-hosted' } };

it('keeps global package admission available to a platform administrator without a selected organisation', async () => {
    fetchMock.mockImplementation(async (url: string) => {
        if (url === '/auth/organizations' || url === '/auth/groups') return respond(200, []);
        if (url.endsWith('/studio-code-admin/vendors')) return respond(200, { vendors: [] });
        return respond(404, {});
    });
    const user = { ...USER, organizationId: null, isAdmin: true };
    render(withQueryClient(<OrgInfoPanel user={user} orgId={null} activeSection="integration_cache" />));
    expect(await screen.findByText('Libraries for app code')).toBeVisible();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/studio-code-admin/vendors'))).toBe(true));
    expect(screen.getByText('Libraries for app code')).toBeVisible();
});

type Put = { url: string; body: Record<string, unknown> };
let puts: Put[];

beforeEach(() => {
    puts = [];
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
        if ((init.method || 'GET') === 'PUT') {
            puts.push({ url: String(url), body: JSON.parse(String(init.body)) });
            return respond(200, { success: true });
        }
        if (url === '/auth/organizations') return respond(200, [ORG]);
        if (url === '/auth/groups') return respond(200, []);
        return respond(404, {});
    });
});

it('saves what the form shows now, not the state after the first keystroke', async () => {
    const user = userEvent.setup();
    render(withQueryClient(<OrganisationSection user={USER} activeSection="info" />));
    const name = await screen.findByDisplayValue('Old BV');

    await user.clear(name);
    await user.type(name, 'Acme BV');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].url).toBe('/auth/organizations/org1');
    expect(puts[0].body.name).toBe('Acme BV');
    expect(puts[0].body).not.toHaveProperty('id');
});

it('after a save, a further edit is saved too and the bar knows it is dirty again', async () => {
    const user = userEvent.setup();
    render(withQueryClient(<OrganisationSection user={USER} activeSection="info" />));
    const name = await screen.findByDisplayValue('Old BV');

    await user.type(name, ' one');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body.name).toBe('Old BV one');

    await user.type(name, ' two');
    const save = screen.getByRole('button', { name: 'Save changes' });
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1].body.name).toBe('Old BV one two');
});

it('an edit typed while the save is in flight keeps the bar dirty', async () => {
    let release: () => void = () => {};
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
        if ((init.method || 'GET') === 'PUT') {
            puts.push({ url: String(url), body: JSON.parse(String(init.body)) });
            await new Promise<void>(r => { release = r; });
            return respond(200, { success: true });
        }
        return base(url, init);
    });
    const user = userEvent.setup();
    render(withQueryClient(<OrganisationSection user={USER} activeSection="info" />));
    const name = await screen.findByDisplayValue('Old BV');

    await user.type(name, ' one');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    await user.type(name, ' two');
    release();

    // Once the PUT returns the button reads "Save changes" again, and it must
    // stay enabled: " two" never reached the server.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled());
});

// ── Organisation Info: named once (by the dashboard frame there, by OrganisationSection
// outside it, never by the panel); every label names its field.
describe('Organisation Info page', () => {
    const CLOUD_USER = { ...USER, featureFlags: { deploymentMode: 'cloud' } };
    const serve = (org: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
        fetchMock.mockImplementation(async (url: string) => {
            if (url === '/auth/organizations') return respond(200, [org]);
            if (url === '/auth/groups') return respond(200, []);
            if (Object.hasOwn(extra, url)) return respond(200, extra[url]);
            return respond(404, {});
        });
    };

    it('has one page title on a phone, none of the panel\'s own, and ties its labels to their fields', async () => {
        const { unmount } = render(withQueryClient(<OrganisationSection user={CLOUD_USER} activeSection="info" />));
        expect(await screen.findByLabelText('Company Name')).toHaveValue('Old BV');
        expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Organisation info']);
        expect(screen.getByLabelText('Country').tagName).toBe('SELECT');
        unmount();

        // In the admin dashboard (an organisation named) the AdminPage frame draws it, and only it.
        render(withQueryClient(
            <AdminPage title="Organisation info"><OrganisationSection user={CLOUD_USER} activeSection="info" orgId="org1" /></AdminPage>,
        ));
        expect(await screen.findByLabelText('Company Name')).toHaveValue('Old BV');
        // Changed on purpose (admin redesign): the frame's title is the page's one h1.
        expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([]);
        const headings = screen.getAllByRole('heading', { level: 1 });
        expect(headings.map(h => h.textContent)).toEqual(['Organisation info']);
        expect(screen.getByTestId('admin-page-header')).toContainElement(headings[0] ?? null);
    });

    it('asks for invoicing on cloud only; a self-hosted server keeps the registration numbers', async () => {
        const { unmount } = render(withQueryClient(<OrganisationSection user={CLOUD_USER} activeSection="info" />));
        await screen.findByLabelText('Company Name');
        expect(screen.getByLabelText('Country')).toBeInTheDocument();
        unmount();

        // The deployment mode is the server's (LicenseContext), not the user's.
        const selfHosted = { hasFeature: () => false, deploymentMode: 'self-hosted' } as Partial<ContextType<typeof LicenseContext>> as ContextType<typeof LicenseContext>;
        render(withQueryClient(<LicenseContext.Provider value={selfHosted}><OrganisationSection user={USER} activeSection="info" /></LicenseContext.Provider>));
        await screen.findByLabelText('Company Name');
        expect(screen.queryByLabelText('Country')).toBeNull();
        expect(screen.getByRole('heading', { name: 'Legal details' })).toBeInTheDocument();
        expect(screen.getByLabelText('Chamber of Commerce (KVK)')).toBeInTheDocument();
    });

    it('shows the Nextcloud binding of the organisation it edits, its sync mode in words', async () => {
        serve({ ...ORG, nc_instance_id: 'nc1', nc_base_url: 'https://cloud.example', nc_sync_mode: 'selective_groups' });
        // The viewer's own session has no Nextcloud: the banner follows the organisation.
        render(withQueryClient(<OrganisationSection user={{ ...USER, ncOrg: null }} activeSection="info" />));
        expect(await screen.findByText('Provisioned through Nextcloud')).toBeInTheDocument();
        expect(screen.getByText('Selected groups only')).toBeInTheDocument();
        expect(screen.queryByText(/selective/)).toBeNull();
        expect(screen.getByRole('button', { name: /Open the Nextcloud settings/ })).toBeInTheDocument();
    });

    it('has no Nextcloud banner for an organisation without a binding, whatever the viewer\'s own session says', async () => {
        render(withQueryClient(<OrganisationSection user={{ ...USER, ncOrg: { instanceId: 'mine' } }} activeSection="info" />));
        await screen.findByLabelText('Company Name');
        expect(screen.queryByText('Provisioned through Nextcloud')).toBeNull();
    });

    it('shows the default language read only, and points a platform admin to Languages', async () => {
        const languages = { '/api/languages/org/default': { defaultLocale: 'nl', locales: [{ code: 'en', name: 'English' }, { code: 'nl', name: 'Nederlands' }] } };
        serve(ORG, languages);
        const { unmount } = render(withQueryClient(<OrganisationSection user={{ ...USER, isAdmin: true }} activeSection="info" />));
        expect(await screen.findByText('Nederlands')).toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: /language/i })).toBeNull();
        expect(screen.getByRole('button', { name: /Change it under Languages/ })).toBeInTheDocument();
        unmount();

        render(withQueryClient(<OrganisationSection user={USER} activeSection="info" />));
        expect(await screen.findByText('Nederlands')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Change it under Languages/ })).toBeNull();
        expect(screen.getByText(/Only a platform administrator can change it/)).toBeInTheDocument();
    });

    // The block brings its own divider: on a server with one language the page
    // used to end on a bare dividing line with nothing under it.
    it('draws neither the default language nor a divider for it on a server with one language', async () => {
        serve(ORG, { '/api/languages/org/default': { defaultLocale: 'en', locales: [{ code: 'en', name: 'English' }] } });
        render(withQueryClient(<OrganisationSection user={{ ...USER, isAdmin: true }} activeSection="info" />));
        const name = await screen.findByLabelText('Company Name');
        await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === '/api/languages/org/default')).toBe(true));
        await new Promise(r => setTimeout(r, 0));
        expect(screen.queryByTestId('org-default-language')).toBeNull();
        const page = name.closest('.space-y-8');
        expect(page?.lastElementChild?.textContent).not.toBe('');
    });

    it('has no image limits: they are on the Models page now', async () => {
        render(withQueryClient(<OrganisationSection user={USER} activeSection="info" />));
        await screen.findByLabelText('Company Name');
        expect(screen.queryByLabelText('Per hour')).toBeNull();
    });
});

// ── Logo: the upload and remove endpoints store the change themselves, so
// their result is the truth the screen has to show.
describe('logo', () => {
    const serveLogo = (logo: string, answer: (method: string) => ReturnType<typeof respond> | null) => {
        fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
            const method = init.method || 'GET';
            if (method !== 'GET') return answer(method) ?? respond(200, {});
            if (url === '/auth/organizations') return respond(200, [{ ...ORG, logo }]);
            if (url === '/auth/groups') return respond(200, []);
            return respond(404, {});
        });
    };
    const png = () => new File(['png'], 'logo.png', { type: 'image/png' });

    it('a refused removal says so and keeps the logo', async () => {
        serveLogo('/uploads/old.png', (m) => (m === 'DELETE' ? respond(500, {}) : null));
        const user = userEvent.setup();
        render(withQueryClient(<OrganisationSection user={USER} activeSection="info" />));

        await user.click(await screen.findByRole('button', { name: 'Remove logo' }));

        expect(await screen.findByText(/Failed to remove logo/)).toBeInTheDocument();
        expect(screen.queryByText(/Logo removed/)).toBeNull();
        expect(screen.getByRole('img', { name: 'Logo' })).toBeInTheDocument();
    });

    it('a refused upload says so instead of saying nothing', async () => {
        serveLogo('', (m) => (m === 'POST' ? respond(400, { error: 'No file uploaded' }) : null));
        const user = userEvent.setup();
        render(withQueryClient(<OrganisationSection user={USER} activeSection="info" />));

        await user.upload(await screen.findByLabelText('Upload Logo'), png());

        expect(await screen.findByText(/Logo upload failed/)).toBeInTheDocument();
        expect(screen.queryByRole('img', { name: 'Logo' })).toBeNull();
    });

    it('an uploaded logo is already stored, so the form is not left "unsaved"', async () => {
        serveLogo('', (m) => (m === 'POST' ? respond(200, { success: true, logo: '/uploads/new.png' }) : null));
        const user = userEvent.setup();
        render(withQueryClient(<OrganisationSection user={USER} activeSection="info" />));

        await user.upload(await screen.findByLabelText('Upload Logo'), png());

        expect(await screen.findByText(/Logo uploaded/)).toBeInTheDocument();
        expect(screen.getByRole('img', { name: 'Logo' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    });
});

// ── Preferred sign-in method: one choice out of three, so one radio group.
// A preference, not a lock: nothing reads it when someone signs in.
describe('Preferred sign-in method', () => {
    const NAME = 'Preferred sign-in method';

    it('is a radio group that reports and moves its choice', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<OrganisationSection user={USER} activeSection="auth" />));
        const group = await screen.findByRole('radiogroup', { name: NAME });
        const radios = within(group).getAllByRole('radio');
        expect(radios).toHaveLength(3);
        expect(radios.filter(r => r.getAttribute('aria-checked') === 'true')).toHaveLength(0);

        await user.click(within(group).getByRole('radio', { name: /Sign in with Google/ }));
        expect(within(group).getByRole('radio', { name: /Sign in with Google/ })).toHaveAttribute('aria-checked', 'true');

        await user.keyboard('{ArrowDown}');
        const microsoft = within(group).getByRole('radio', { name: /Sign in with Microsoft/ });
        expect(microsoft).toHaveAttribute('aria-checked', 'true');
        expect(microsoft).toHaveFocus();
    });

    it('can change again after it was saved, and says nothing about a lock', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<OrganisationSection user={USER} activeSection="auth" />));
        const group = await screen.findByRole('radiogroup', { name: NAME });

        await user.click(within(group).getByRole('radio', { name: /Sign in with Google/ }));
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(puts).toHaveLength(1));
        expect(puts[0].body).toEqual({ authMethod: 'google' });

        const microsoft = within(group).getByRole('radio', { name: /Sign in with Microsoft/ });
        expect(microsoft).toBeEnabled();
        await user.click(microsoft);
        const save = screen.getByRole('button', { name: 'Save changes' });
        await waitFor(() => expect(save).toBeEnabled());
        await user.click(save);
        await waitFor(() => expect(puts).toHaveLength(2));
        expect(puts[1].body).toEqual({ authMethod: 'microsoft' });
        expect(screen.queryByText(/locked|cannot be changed|Choose carefully/i)).toBeNull();
    });

    it('a pick made while the save is in flight stays an unsaved change', async () => {
        let release: () => void = () => {};
        const base = fetchMock.getMockImplementation()!;
        fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
            if ((init.method || 'GET') === 'PUT') {
                puts.push({ url: String(url), body: JSON.parse(String(init.body)) });
                await new Promise<void>(r => { release = r; });
                return respond(200, { success: true });
            }
            return base(url, init);
        });
        const user = userEvent.setup();
        render(withQueryClient(<OrganisationSection user={USER} activeSection="auth" />));
        const group = await screen.findByRole('radiogroup', { name: NAME });

        await user.click(within(group).getByRole('radio', { name: /Sign in with Google/ }));
        await user.click(screen.getByRole('button', { name: /Save changes|Saving/ }));
        await waitFor(() => expect(puts).toHaveLength(1));
        await user.click(within(group).getByRole('radio', { name: /Sign in with Microsoft/ }));
        release();

        await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled());
        expect(within(group).getByRole('radio', { name: /Sign in with Microsoft/ })).toHaveAttribute('aria-checked', 'true');
    });
});

// ── Allowed Domains: icon buttons need a name, and errors are read out.
describe('AllowedDomainsEditor', () => {
    function Harness() {
        const { t } = useTranslation();
        const [domains, setDomains] = React.useState<string[]>(['acme.nl']);
        return <AllowedDomainsEditor domains={domains} onChange={setDomains} t={t} />;
    }

    it('names its buttons and its input, and announces a refused domain', async () => {
        const user = userEvent.setup();
        render(withQueryClient(<Harness />));
        const input = screen.getByRole('textbox', { name: 'Allowed domains' });

        await user.type(input, 'acme.nl{Enter}');
        expect(screen.getByRole('alert')).toHaveTextContent('Domain "acme.nl" is already added');

        await user.clear(input);
        await user.type(input, 'not a domain');
        await user.click(screen.getByRole('button', { name: 'Add domain' }));
        expect(screen.getByRole('alert')).toHaveTextContent('Invalid domain format: "not a domain"');

        await user.click(screen.getByRole('button', { name: 'Remove acme.nl' }));
        expect(screen.queryByRole('button', { name: 'Remove acme.nl' })).toBeNull();
    });
});

// ── License & Usage (cloud): Stripe results, the near-cap CTA and the
// readouts that used to appear twice.
describe('License & Usage', () => {
    const CLOUD_USER = { ...USER, featureFlags: { deploymentMode: 'cloud' } };
    const serveCloud = (sub: Record<string, unknown> | null) => {
        fetchMock.mockImplementation(async (url: string) => {
            if (url === '/auth/organizations') return respond(200, [ORG]);
            if (url === '/auth/groups') return respond(200, []);
            if (url === '/api/subscriptions/orgs/org1') return sub ? respond(200, sub) : respond(403, {});
            if (url === '/api/stripe/status') return respond(200, { enabled: true });
            if (url === '/api/stripe/plans') return respond(200, []);
            return respond(404, {});
        });
    };
    const NEAR_CAP = {
        plan_name: 'Team', status: 'active', stripe_subscription_id: 'sub_1',
        effective_limits: { max_cost_per_month: 100 }, current_usage: { cost: 90 },
    };
    const BUSINESS = { id: 'p2', name: 'Business', direction: 'upgrade', price: 99, currency: 'eur', billing_interval: 'monthly', has_stripe_price: true };

    afterEach(() => { window.history.replaceState({}, '', '/'); });

    it('reports a cancelled checkout on the licence page, not in the save bar', async () => {
        window.history.replaceState({}, '', '/app/settings/organisation/license?checkout=cancelled');
        serveCloud(null);
        render(withQueryClient(<OrganisationSection user={CLOUD_USER} activeSection="license" />));

        const note = await screen.findByText('Checkout was cancelled. No changes were made.');
        expect(note.closest('[role="alert"]')).not.toBeNull();
        expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
        expect(window.location.search).toBe('');
    });

    it('"Upgrade plan" near the cap opens the plan picker on this page', async () => {
        serveCloud({ ...NEAR_CAP, changeable_plans: [BUSINESS] });
        const user = userEvent.setup();
        render(withQueryClient(<OrganisationSection user={CLOUD_USER} activeSection="license" />));

        const cta = await screen.findByRole('button', { name: 'Upgrade plan' });
        expect(screen.queryByRole('link', { name: 'Upgrade plan' })).toBeNull();
        expect(screen.queryByText('Business')).toBeNull();
        await user.click(cta);
        expect(await screen.findByText('Business')).toBeInTheDocument();
    });

    it('without a plan to upgrade to, the near-cap banner offers no button', async () => {
        serveCloud({ ...NEAR_CAP, changeable_plans: [{ ...BUSINESS, direction: 'downgrade' }] });
        render(withQueryClient(<OrganisationSection user={CLOUD_USER} activeSection="license" />));

        expect(await screen.findByText(/You've used 90% of your AI usage budget/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Upgrade plan' })).toBeNull();
        expect(screen.queryByRole('link', { name: 'Upgrade plan' })).toBeNull();
    });

    it('heads the licence page once on a phone (Settings keeps its own screen title in the bar)', async () => {
        serveCloud(NEAR_CAP);
        render(withQueryClient(<OrganisationSection user={CLOUD_USER} activeSection="license" />));

        expect(await screen.findByText('Usage this period')).toBeInTheDocument();
        expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Licence & usage']);
    });

    it('reads AI usage out once, in "Usage this period"', async () => {
        serveCloud(NEAR_CAP);
        render(withQueryClient(<OrganisationSection user={CLOUD_USER} activeSection="license" />));

        expect(await screen.findByText('Usage this period')).toBeInTheDocument();
        expect(screen.queryByText('AI usage of cap this period')).toBeNull();
    });

    it('shows "Add user" and the seat hint once when the billing card carries them', async () => {
        serveCloud({
            plan_name: 'Team', status: 'active', stripe_subscription_id: 'sub_1',
            effective_limits: { max_users: 10 }, current_usage: {},
            billing: { subscription_total: 30, per_seat: true, seat_quantity: 3, plan_price: 10, plan_currency: 'eur', billing_interval: 'monthly' },
        });
        render(withQueryClient(<OrganisationSection user={CLOUD_USER} activeSection="license" />));

        expect(await screen.findByText('Plan limits')).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: /Add user/ })).toHaveLength(1);
        expect(screen.getAllByText(/Inviting a user adds a seat/)).toHaveLength(1);
    });
});
