import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AppList from './AppList';

vi.mock('./studioAppsApi', () => {
    const studioAppsApi = {
        listAccessible: vi.fn(),
        listMine: vi.fn(),
        listTemplates: vi.fn(),
        deleteTemplate: vi.fn(),
        createApp: vi.fn(),
        updateApp: vi.fn(),
        deleteApp: vi.fn(),
        templateUpgrade: vi.fn(),
        exportTemplate: vi.fn(),
        importTemplate: vi.fn(),
        importApp: vi.fn(),
    };
    return { studioAppsApi, default: studioAppsApi };
});

vi.mock('@/components/shared/Toast', () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    return { default: toast, toast };
});

import { studioAppsApi } from './studioAppsApi';
import toast from '@/components/shared/Toast';
import { asMock } from '@/test/mocks';

const OWNED_APP = {
    id: 'app-owned',
    userId: 'u1',
    name: 'My tracker',
    description: 'Owned by me',
    icon: 'Rocket',
    accentColor: '#0F766E',
    isPublished: false,
    updatedAt: '2026-07-01T10:00:00.000Z',
};

const SHARED_APP = {
    id: 'app-shared',
    userId: 'u2',
    name: 'Team portal',
    description: 'Shared with me',
    icon: 'Users',
    accentColor: null,
    isPublished: true,
    updatedAt: '2026-07-02T09:00:00.000Z',
};

beforeEach(() => {
    vi.clearAllMocks();
    // listAccessible includes the caller's own apps too — the component must
    // dedupe by id (owned wins, listed first).
    asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [OWNED_APP, SHARED_APP] });
    asMock(studioAppsApi.listMine).mockResolvedValue({ apps: [OWNED_APP] });
    asMock(studioAppsApi.listTemplates).mockResolvedValue({
        templates: [{
            id: 'tpl_ticket',
            title: 'Ticket tracker',
            description: 'Collect and triage requests.',
            category: 'Forms',
            icon: 'Ticket',
            tags: ['forms'],
        }],
    });
    asMock(studioAppsApi.createApp).mockResolvedValue({ success: true, app: { id: 'app-new', name: 'Ticket tracker' } });
    asMock(studioAppsApi.updateApp).mockResolvedValue({ success: true, app: { ...OWNED_APP, name: 'Renamed' } });
    asMock(studioAppsApi.deleteApp).mockResolvedValue({ success: true });
});

/** "New app" is its own chunk, loaded when it is first opened: open it and wait for its dialog. */
async function openNewApp(user: ReturnType<typeof userEvent.setup>, name: string | RegExp = /New app/) {
    await user.click(await screen.findByRole('button', { name }));
    return within(await screen.findByRole('dialog', {}, { timeout: 5000 }));
}

describe('AppList', () => {
    it('renders owned and shared apps, deduped, with shared cards linking to the run view', async () => {
        render(<AppList onOpen={vi.fn()} />);

        expect(await screen.findByText('My tracker')).toBeInTheDocument();
        expect(screen.getByText('Team portal')).toBeInTheDocument();

        // Deduped: the owned app appears once even though it is in both lists.
        expect(screen.getAllByText('My tracker')).toHaveLength(1);

        // Published badge only on the published app.
        expect(screen.getAllByText('Published')).toHaveLength(1);

        // Owned card is a button (opens the editor) with a kebab; the shared
        // card is a plain anchor to the standalone run view.
        expect(screen.getByRole('button', { name: 'Actions for My tracker' })).toBeInTheDocument();
        const sharedCard = screen.getByText('Team portal').closest('a');
        expect(sharedCard).not.toBeNull();
        expect(sharedCard!.getAttribute('href')).toBe('/app/apps/app-shared');
    });

    it('searches names and descriptions and keeps owner, builder and shared actions separate', async () => {
        const co = { ...SHARED_APP, id: 'app-collab', name: 'Café orders', description: 'Week overview', buildRole: 'builder', isPublished: false };
        asMock(studioAppsApi.listMine).mockResolvedValue({ apps: [OWNED_APP, co] });
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        const query = await screen.findByRole('searchbox', { name: 'Search apps' });
        await user.type(query, 'weEK cafe');
        expect(screen.getByText('Café orders')).toBeVisible();
        expect(screen.queryByText('Team portal')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Actions for Café orders' })).toBeNull();
        await user.selectOptions(screen.getByLabelText('Filter apps by access'), 'Co-editing');
        await user.selectOptions(screen.getByLabelText('Publication status'), 'Published apps');
        expect(screen.getByText('No matching apps')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Clear search and filters' }));
        expect(query).toHaveValue('');
        await user.selectOptions(screen.getByLabelText('Sort apps'), 'Name A–Z');
        expect(screen.getByText('Café orders').compareDocumentPosition(screen.getByText('My tracker')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await user.selectOptions(screen.getByLabelText('Filter apps by access'), 'Shared with me');
        expect(screen.getByText('Team portal').closest('a')).toHaveAttribute('href', '/app/apps/app-shared');
        expect(screen.queryByText('Café orders')).toBeNull();
        await user.selectOptions(screen.getByLabelText('Filter apps by access'), 'My apps');
        expect(screen.getByRole('button', { name: 'Actions for My tracker' })).toBeVisible();
        expect(onOpen).not.toHaveBeenCalled();
        expect(studioAppsApi.listMine).toHaveBeenCalledOnce();
    });

    it('keeps the card action menu separate from opening an app, including from the keyboard', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        const menu = await screen.findByRole('button', { name: 'Actions for My tracker' });
        menu.focus();
        await user.keyboard('{Enter}');
        expect(await screen.findByRole('menuitem', { name: 'Open' })).toHaveFocus();
        await user.keyboard('{ArrowDown}');
        expect(screen.getByRole('menuitem', { name: 'Rename' })).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(menu).toHaveFocus();
        expect(onOpen).not.toHaveBeenCalled();
        screen.getByRole('button', { name: 'My tracker' }).focus();
        await user.keyboard('{Enter}');
        expect(onOpen).toHaveBeenCalledOnce();
    });

    it('calls onOpen with the app when an owned card is clicked', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);

        await user.click(await screen.findByText('My tracker'));
        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onOpen.mock.calls[0][0]).toMatchObject({ id: 'app-owned' });
    });

    it('lists an app the person builds, published or not, marked Builder and without the owner\'s rename and delete', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        const BUILT = { ...SHARED_APP, id: 'app-built', name: 'Their draft', isPublished: false, buildRole: 'builder' };
        asMock(studioAppsApi.listMine).mockResolvedValue({ apps: [OWNED_APP, BUILT] });
        render(<AppList onOpen={onOpen} />);
        const name = await screen.findByText('Their draft');
        const card = name.closest('[class*="cursor-pointer"]') as HTMLElement;
        expect(within(card).getByText('Builder')).toBeInTheDocument();
        expect(within(card).queryByLabelText(/more|actions/i)).toBeNull();
        await user.click(name);
        expect(onOpen.mock.calls[0][0]).toMatchObject({ id: 'app-built' });
    });

    it('creates a draft app and hands the chosen design brief to the editor only', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        const modal = await openNewApp(user, 'Build with AI');
        const next = modal.getByRole('button', { name: 'Continue to builder' });
        expect(next).toBeDisabled();
        await user.type(modal.getByLabelText('Name'), 'Fictional sales');
        await user.click(modal.getByRole('button', { name: 'Sales' }));
        await user.click(modal.getByRole('button', { name: 'Dark console' }));
        expect(studioAppsApi.createApp).not.toHaveBeenCalled();
        await user.click(next);
        await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
        expect(studioAppsApi.createApp).toHaveBeenCalledWith({ name: 'Fictional sales', designPreset: 'midnight' });
        expect(onOpen.mock.calls[0][1].prompt).toContain('CRM');
        expect(onOpen.mock.calls[0][1].prompt).toContain('midnight');
        expect(onOpen.mock.calls[0][1].prompt).toContain('Start on the blank home screen');
        expect(onOpen.mock.calls[0][1].prompt).toContain('standard or custom parts');
        expect(onOpen.mock.calls[0][1].prompt).toContain('Keep each part editable');
        expect(onOpen.mock.calls[0][1].brief).toMatchObject({ direction: 'midnight', method: 'auto', request: expect.stringContaining('CRM') });
    });

    it('can ask AI to author an entire app from scratch and review the brief before sending it', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        const modal = await openNewApp(user, 'Build with AI');
        await user.click(modal.getByRole('button', { name: 'Service desk' }));
        const preferences = modal.getByText('Component preferences');
        expect(preferences.closest('details')).not.toHaveAttribute('open');
        await user.click(preferences);
        expect(modal.getByRole('radio', { name: 'Automatic' })).toBeChecked();
        await user.click(modal.getByRole('radio', { name: 'Custom controls' }));
        expect(onOpen).not.toHaveBeenCalled();
        await user.click(modal.getByRole('button', { name: 'Continue to builder' }));
        await waitFor(() => expect(onOpen).toHaveBeenCalledOnce());
        const prompt = onOpen.mock.calls[0][1].prompt;
        expect(onOpen.mock.calls[0][1].brief.method).toBe('code');
        expect(prompt).not.toMatch(/React|TypeScript|JSX|Vite/);
        for (const piece of ['service desk', 'Build the app', 'reusable custom controls', 'edit each part separately',
            'temporary choices', 'Respect access permissions', 'Check the controls, phone layout and empty states']) {
            expect(prompt).toContain(piece);
        }
    });

    it('keeps a style from the full gallery when it folds back into the short list', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        const modal = await openNewApp(user, 'Build with AI');
        await user.click(modal.getByRole('button', { name: /All styles/ }));
        await user.click(modal.getByRole('button', { name: 'Ledger' }));
        await user.click(modal.getByRole('button', { name: 'Show fewer styles' }));
        expect(modal.getByRole('button', { name: 'Ledger' })).toHaveAttribute('aria-pressed', 'true');
        await user.click(modal.getByRole('button', { name: 'Sales' }));
        await user.click(modal.getByRole('button', { name: 'Continue to builder' }));
        expect(studioAppsApi.createApp).toHaveBeenCalledWith({ designPreset: 'ledger' });
        expect(onOpen.mock.calls[0][1].prompt).toContain('ledger');
    });

    it('New app modal shows the template gallery and creates from a template', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        await screen.findByText('My tracker');

        await openNewApp(user);
        expect(await screen.findByRole('dialog')).toBeInTheDocument();

        await user.click(screen.getByRole('tab', { name: 'From template' }));
        expect(await screen.findByText('Ticket tracker')).toBeInTheDocument();
        expect(screen.getByText('Forms')).toBeInTheDocument();
        expect(screen.getByText('Collect and triage requests.')).toBeInTheDocument();

        await user.click(screen.getByText('Ticket tracker'));
        await waitFor(() => expect(studioAppsApi.createApp).toHaveBeenCalledWith({ templateId: 'tpl_ticket' }));
        await waitFor(() => expect(onOpen).toHaveBeenCalledWith({ id: 'app-new', name: 'Ticket tracker' }));
    });

    it('finds a starter by its tags, narrows to our own templates and opens the right app', async () => {
        const user = userEvent.setup();
        asMock(studioAppsApi.listTemplates).mockResolvedValue({ templates: [
            { id: 'utpl_ours', title: 'Café projects', category: 'Data', source: 'captured' },
            { id: 'app-project-desk', title: 'Project desk', tags: ['capacity'], category: 'Data', source: 'builtin' },
        ] });
        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('My tracker');
        await openNewApp(user);
        await user.click(screen.getByRole('tab', { name: 'From template' }));
        const search = await screen.findByRole('searchbox', { name: 'Search templates' });
        await user.type(search, 'CAPACITY project');
        expect(screen.queryByText('Café projects')).toBeNull();
        expect(screen.getByText('Use template')).toBeVisible();
        await user.selectOptions(screen.getByLabelText('Template category'), 'Our templates');
        await user.click(screen.getByText('Clear search and filters'));
        expect(search).toHaveValue('');
        await user.type(search, 'cafe');
        expect(screen.getByText('Café projects')).toBeVisible();
        expect(screen.queryByText('Use template')).toBeNull();
        await user.clear(search);
        await user.click(screen.getByText('Use template'));
        expect(studioAppsApi.createApp).toHaveBeenCalledWith({ templateId: 'app-project-desk' });
    });

    it('says so when a template installs its screens but not its data', async () => {
        const user = userEvent.setup();
        // The silent version of this produced an app with every screen, no
        // tables and no mailbox connector — indistinguishable from a template
        // that never had them. The app is still created and still opened; the
        // difference is that someone is told.
        asMock(studioAppsApi.createApp).mockResolvedValue({
            success: true,
            app: { id: 'app-new', name: 'Ticket tracker' },
            dataInstall: { ok: false, error: 'relation "studio_app_data_meta" does not exist' },
        });
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        await screen.findByText('My tracker');

        await openNewApp(user);
        await user.click(screen.getByRole('tab', { name: 'From template' }));
        await screen.findByText('Ticket tracker');
        await user.click(screen.getByText('Ticket tracker'));

        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(asMock(toast.error).mock.calls[0][0]).toMatch(/tables and connections did not install/);
        expect(toast.success).not.toHaveBeenCalled();
        // Still opened — the screens are real and the data can be retried.
        await waitFor(() => expect(onOpen).toHaveBeenCalled());
    });

    it('offers a "Remix with AI" action per template that creates then opens with a remix intent', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        await screen.findByText('My tracker');

        await openNewApp(user);
        await user.click(screen.getByRole('tab', { name: 'From template' }));
        await screen.findByText('Ticket tracker');

        // The remix affordance renders on the template card.
        const remix = screen.getByRole('button', { name: /Remix with AI/ });
        expect(remix).toBeInTheDocument();

        await user.click(remix);

        // Creates from the template …
        await waitFor(() => expect(studioAppsApi.createApp).toHaveBeenCalledWith({ templateId: 'tpl_ticket' }));
        // … then opens the editor with a remix intent (templateId + a prompt for
        // the AI builder), so the second onOpen arg carries the remix options.
        await waitFor(() => expect(onOpen).toHaveBeenCalled());
        const [openedApp, openOptions] = onOpen.mock.calls[0];
        expect(openedApp).toMatchObject({ id: 'app-new' });
        expect(openOptions).toMatchObject({ remix: true, templateId: 'tpl_ticket' });
        expect(typeof openOptions.prompt).toBe('string');
        expect(openOptions.prompt.length).toBeGreaterThan(0);
    });

    it('using a template as-is (not remix) opens without a remix intent', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        await screen.findByText('My tracker');

        await openNewApp(user);
        await user.click(screen.getByRole('tab', { name: 'From template' }));
        await screen.findByText('Ticket tracker');

        // Clicking the card body (the title) creates + opens the plain way —
        // single-arg onOpen(app), no remix intent.
        await user.click(screen.getByText('Ticket tracker'));
        await waitFor(() => expect(studioAppsApi.createApp).toHaveBeenCalledWith({ templateId: 'tpl_ticket' }));
        await waitFor(() => expect(onOpen).toHaveBeenCalledWith({ id: 'app-new', name: 'Ticket tracker' }));
    });

    // ── Captured templates (made from an app with app_save_as_template) ──

    it('marks a captured template as the org\'s own and lets it be deleted', async () => {
        const user = userEvent.setup();
        asMock(studioAppsApi.listTemplates).mockResolvedValue({
            templates: [
                { id: 'tpl_ticket', title: 'Ticket tracker', description: 'Built in.', category: 'Forms', icon: 'Ticket', source: 'builtin' },
                { id: 'utpl_abc', title: 'Aanvraag automatisering', description: 'Van ons.', category: 'Sales', icon: 'ClipboardList', source: 'captured', version: 2 },
            ],
        });
        asMock(studioAppsApi.deleteTemplate).mockResolvedValue({ success: true });

        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('My tracker');
        await openNewApp(user);
        await user.click(screen.getByRole('tab', { name: 'From template' }));
        await screen.findByText('Aanvraag automatisering');

        // The provenance badge tells you this carries your own data model.
        expect(screen.getByText('Own')).toBeInTheDocument();

        // Exactly one delete affordance: the built-in template is code and
        // cannot be removed from the gallery.
        const removes = screen.getAllByRole('button', { name: /Delete/ });
        expect(removes).toHaveLength(1);

        await user.click(removes[0]);
        await waitFor(() => expect(studioAppsApi.deleteTemplate).toHaveBeenCalledWith('utpl_abc'));
        // Gone from the gallery once the server confirmed.
        await waitFor(() => expect(screen.queryByText('Aanvraag automatisering')).not.toBeInTheDocument());
        expect(screen.getByText('Ticket tracker')).toBeInTheDocument();
    });

    it('keeps a captured template listed when the delete fails', async () => {
        const user = userEvent.setup();
        asMock(studioAppsApi.listTemplates).mockResolvedValue({
            templates: [{ id: 'utpl_abc', title: 'Eigen sjabloon', description: 'x', category: 'Sales', icon: 'ClipboardList', source: 'captured', version: 1 }],
        });
        asMock(studioAppsApi.deleteTemplate).mockRejectedValue(new Error('Only the creator can delete it'));

        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('My tracker');
        await openNewApp(user);
        await user.click(screen.getByRole('tab', { name: 'From template' }));
        await screen.findByText('Eigen sjabloon');

        await user.click(screen.getByRole('button', { name: /Delete/ }));
        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(screen.getByText('Eigen sjabloon')).toBeInTheDocument();
    });

    it('creates a blank app with the typed name', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        await screen.findByText('My tracker');

        await openNewApp(user);
        await user.clear(screen.getByPlaceholderText('e.g. Vacation requests'));
        await user.type(screen.getByPlaceholderText('e.g. Vacation requests'), 'Vacation requests');
        await user.click(screen.getByRole('button', { name: /Create app/ }));

        await waitFor(() => expect(studioAppsApi.createApp).toHaveBeenCalledWith({ name: 'Vacation requests' }));
        await waitFor(() => expect(onOpen).toHaveBeenCalled());
    });

    it('deletes an owned app after confirmation', async () => {
        const user = userEvent.setup();
        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('My tracker');

        await user.click(screen.getByRole('button', { name: 'Actions for My tracker' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete' }));

        // ConfirmDialog: nothing deleted until confirmed.
        expect(studioAppsApi.deleteApp).not.toHaveBeenCalled();
        expect(await screen.findByRole('dialog')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(studioAppsApi.deleteApp).toHaveBeenCalledWith('app-owned'));
        await waitFor(() => expect(screen.queryByText('My tracker')).not.toBeInTheDocument());
    });

    it('renames an owned app through the small modal', async () => {
        const user = userEvent.setup();
        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('My tracker');

        await user.click(screen.getByRole('button', { name: 'Actions for My tracker' }));
        await user.click(screen.getByRole('menuitem', { name: 'Rename' }));

        const input = await screen.findByLabelText('App name');
        await user.clear(input);
        await user.type(input, 'Renamed');
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(studioAppsApi.updateApp).toHaveBeenCalledWith('app-owned', { name: 'Renamed' }));
        expect(await screen.findByText('Renamed')).toBeInTheDocument();
    });

    it('shows an amber storage pill on an owned card above 80% of the DB cap, and not below', async () => {
        asMock(studioAppsApi.listMine).mockResolvedValue({
            apps: [
                { ...OWNED_APP, id: 'app-full', name: 'Nearly full', usage: { dbBytes: 1, dbRatio: 0.82 } },
                { ...OWNED_APP, id: 'app-roomy', name: 'Roomy', usage: { dbBytes: 1, dbRatio: 0.5 } },
            ],
        });
        asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [] });

        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('Nearly full');

        // Over-threshold app shows the pill with a rounded percent.
        expect(screen.getByText('Storage 82%')).toBeInTheDocument();
        // Under-threshold app shows no storage pill at all.
        expect(screen.queryByText(/Storage 50%/)).not.toBeInTheDocument();
        expect(screen.getAllByText(/Storage \d+%/)).toHaveLength(1);
    });

    it('renders no storage pill when a card carries no usage field (e.g. shared apps)', async () => {
        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('My tracker');
        expect(screen.queryByText(/Storage \d+%/)).not.toBeInTheDocument();
    });

    it('stops retrying a failing template fetch and shows the error state with Try again', async () => {
        const user = userEvent.setup();
        asMock(studioAppsApi.listTemplates).mockRejectedValue(new Error('Templates are unavailable.'));
        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('My tracker');

        await openNewApp(user);
        await user.click(screen.getByRole('tab', { name: 'From template' }));

        // The failed fetch leaves templates null — the load must NOT loop.
        expect(await screen.findByText('Templates are unavailable.')).toBeInTheDocument();
        await waitFor(() => expect(studioAppsApi.listTemplates).toHaveBeenCalledTimes(2));
        await new Promise((r) => { setTimeout(r, 50); });
        expect(studioAppsApi.listTemplates).toHaveBeenCalledTimes(2);

        // A deliberate retry gets a fresh budget and recovers.
        asMock(studioAppsApi.listTemplates).mockResolvedValue({
            templates: [{ id: 'tpl_ticket', title: 'Ticket tracker', description: 'Collect and triage requests.' }],
        });
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('Ticket tracker')).toBeInTheDocument();
    });

    it('shows "Update available" on an upgradable owned card, confirms, then upgrades and reloads', async () => {
        const user = userEvent.setup();
        asMock(studioAppsApi.listMine).mockResolvedValue({
            apps: [
                { ...OWNED_APP, templateUpgrade: { available: true, fromVersion: 1, toVersion: 2 } },
                { ...OWNED_APP, id: 'app-current', name: 'Up to date', templateUpgrade: { available: false } },
            ],
        });
        asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [] });
        asMock(studioAppsApi.templateUpgrade).mockResolvedValue({ ok: true, fromVersion: 1, toVersion: 2 });

        const onOpen = vi.fn();
        render(<AppList onOpen={onOpen} />);
        await screen.findByText('My tracker');

        // Only the upgradable card carries the pill.
        expect(screen.getAllByRole('button', { name: 'Update available' })).toHaveLength(1);

        // Clicking the pill opens the confirm dialog — it must NOT open
        // the editor (the whole card is a click target) and nothing runs yet.
        await user.click(screen.getByRole('button', { name: 'Update available' }));
        expect(onOpen).not.toHaveBeenCalled();
        expect(studioAppsApi.templateUpgrade).not.toHaveBeenCalled();
        expect(await screen.findByText('The app is updated to the latest template version. Your data stays.')).toBeInTheDocument();

        // Confirming calls the upgrade route and reloads the list.
        await user.click(screen.getByRole('button', { name: 'Update' }));
        await waitFor(() => expect(studioAppsApi.templateUpgrade).toHaveBeenCalledWith('app-owned'));
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        // load() ran once on mount and once after the upgrade.
        expect(studioAppsApi.listMine).toHaveBeenCalledTimes(2);
    });

    it('renders no update pill on shared cards or when templateUpgrade is absent', async () => {
        render(<AppList onOpen={vi.fn()} />);
        await screen.findByText('My tracker');
        expect(screen.queryByRole('button', { name: 'Update available' })).not.toBeInTheDocument();
    });

    it('renders the empty state with the AI note when there are no apps', async () => {
        asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [] });
        asMock(studioAppsApi.listMine).mockResolvedValue({ apps: [] });
        render(<AppList onOpen={vi.fn()} />);

        expect(await screen.findByText('Build your first app')).toBeInTheDocument();
        expect(screen.getByText(/AI can build it for you/i)).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Start with a request' }));
        expect(await screen.findByRole('dialog')).toBeVisible();
        expect(screen.getByText('Component preferences')).toBeVisible();
    });

    // Importing a file (a template or an app archive) and exporting a gallery
    // template to one: AppList.import.test.tsx.
});
