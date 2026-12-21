import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the api + directory + toast before importing the component (vi.mock is
// hoisted). PublishModal builds the PATCH payload and calls studioAppsApi.publish;
// these tests assert the EXACT payload per audience mode.
vi.mock('../studioAppsApi', () => {
    const studioAppsApi = { publish: vi.fn(), checkApp: vi.fn(), setNextcloudMenu: vi.fn() };
    return { default: studioAppsApi, studioAppsApi };
});
vi.mock('../rbac/useAppRoles', () => ({ default: vi.fn(), useOrgDirectory: vi.fn() }));
vi.mock('@/components/shared/Toast', () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    return { default: toast, toast };
});

import toast from '@/components/shared/Toast';
import PublishModal from './PublishModal';
import useAppRoles, { useOrgDirectory } from '../rbac/useAppRoles';
import { studioAppsApi } from '../studioAppsApi';

const DIRECTORY = {
    groups: [{ id: 'g1', name: 'Sales' }, { id: 'g2', name: 'Engineering' }],
    users: [],
    isLoading: false,
    available: true,
};

// Two tables on the shipped defaults — access.default 'app', roleMapping.default
// 'app' — i.e. exactly what an owner who never opened Roles & access publishes.
const TABLES = [
    { id: 'tbl_1', key: 'absences', name: 'Absences', fields: [], access: { default: 'app', roles: {}, rowFilters: {} } },
    { id: 'tbl_2', key: 'employees', name: 'Employees', fields: [], access: { default: 'app', roles: {}, rowFilters: {} } },
];

function access({ tables = TABLES, roleMapping = { default: 'app', byGroup: {} }, connectors = [], ...rest } = {}) {
    const model = { modelVersion: 1, roles: [], roleMapping, tables, connectors };
    return { model, tables, roles: [], roleMapping, members: [], isLoading: false, isError: false, hasModel: true, ...rest };
}

/** The consequence panel's sentences, whitespace-collapsed and joined. */
function impactText() {
    return [...screen.getByTestId('publish-data-impact').querySelectorAll('p')]
        .map((p) => p.textContent.replace(/\s+/g, ' ').trim())
        .join(' ');
}

const privateApp = { id: 'app-1', name: 'Tracker', isPublished: false, sharedGroups: [] };
const orgApp = { id: 'app-1', name: 'Tracker', isPublished: true, sharedGroups: [], publishedAt: '2026-07-01T10:00:00Z' };

// A two-screen definition so path resolution has something real to walk.
const DEFINITION = {
    screens: [
        {
            id: 'scr_home',
            name: 'Overview',
            sections: [
                { id: 'sec_a', children: [{ id: 'cmp_btn' }] },
                { id: 'sec_b', children: [{ id: 'cmp_grid', children: [{ id: 'cmp_inner' }] }] },
            ],
        },
        { id: 'scr_two', name: 'Requests', sections: [{ id: 'sec_c', children: [] }] },
    ],
};

/** The 422 studioAppsApi.publish throws for a draft the server refuses. */
function rejection({ errors = [], warnings = [] } = {}) {
    const err = new Error('Fix the app\'s validation errors before publishing');
    err.status = 422;
    err.body = { error: err.message, errors, warnings };
    return err;
}

const ERR_BUTTON = {
    code: 'action.automation_missing',
    severity: 'error',
    path: 'screens[0].sections[1].children[0].children[0].props.onClick',
    message: 'Button "Go" references an automation the owner does not have.',
    hint: 'Pick an automation the app owner owns.',
};
const ERR_NO_PATH = {
    code: 'screens.missing',
    severity: 'error',
    path: 'screens',
    message: 'An app needs at least one page.',
    hint: 'Add a page before publishing.',
};

beforeEach(() => {
    vi.clearAllMocks();
    useOrgDirectory.mockReturnValue(DIRECTORY);
    useAppRoles.mockReturnValue(access());
    studioAppsApi.publish.mockResolvedValue({ success: true, isPublished: true, sharedGroups: [] });
    studioAppsApi.setNextcloudMenu.mockResolvedValue({ success: true, nextcloudMenu: true, ncConnected: true, ncSync: 'synced' });
    studioAppsApi.checkApp.mockResolvedValue({
        ok: true, static: { errors: [], warnings: [] },
        bindings: [], roleFindings: [], actions: [], emptyTables: [],
    });
});

describe('PublishModal', () => {
    it('Private → PATCH { isPublished: false }', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockResolvedValue({ success: true, isPublished: false, sharedGroups: [] });
        const onPublished = vi.fn();
        render(<PublishModal open app={orgApp} onClose={vi.fn()} onPublished={onPublished} />);

        await user.click(screen.getByRole('radio', { name: /Private/i }));
        await user.click(screen.getByRole('button', { name: 'Make private' }));

        await waitFor(() => expect(studioAppsApi.publish).toHaveBeenCalledTimes(1));
        expect(studioAppsApi.publish).toHaveBeenCalledWith('app-1', { isPublished: false });
        await waitFor(() => expect(onPublished).toHaveBeenCalled());
        expect(onPublished.mock.calls[0][0]).toMatchObject({ id: 'app-1', isPublished: false });
    });

    it('Entire organization → PATCH { isPublished: true, sharedGroups: [] }', async () => {
        const user = userEvent.setup();
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        await waitFor(() => expect(studioAppsApi.publish).toHaveBeenCalledTimes(1));
        expect(studioAppsApi.publish).toHaveBeenCalledWith('app-1', { isPublished: true, sharedGroups: [] });
    });

    it('Specific groups → PATCH { isPublished: true, sharedGroups: [ids] }', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockResolvedValue({ success: true, isPublished: true, sharedGroups: ['g1'] });
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Specific groups/i }));
        // Pick one group.
        await user.click(screen.getByRole('checkbox', { name: 'Sales' }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        await waitFor(() => expect(studioAppsApi.publish).toHaveBeenCalledTimes(1));
        expect(studioAppsApi.publish).toHaveBeenCalledWith('app-1', { isPublished: true, sharedGroups: ['g1'] });
    });

    it('keeps Publish off for "Specific groups" until a group is picked, and says why', async () => {
        const user = userEvent.setup();
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Specific groups/i }));
        const publish = screen.getByRole('button', { name: 'Publish' });
        expect(publish).toBeDisabled();
        expect(publish).toHaveAccessibleDescription('Choose at least one group.');

        await user.click(screen.getByRole('checkbox', { name: 'Engineering' }));
        expect(screen.getByRole('button', { name: 'Publish' })).not.toBeDisabled();
    });

    it('shows the current audience and a live link when already published', () => {
        render(<PublishModal open app={orgApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        expect(screen.getByText('Everyone in your organization')).toBeInTheDocument();
        const link = screen.getByRole('link', { name: /View live/i });
        expect(link).toHaveAttribute('href', '/app/apps/app-1');
    });

    it('reports the version that went live back through onPublished', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockResolvedValue({ success: true, isPublished: true, sharedGroups: [], publishedVersion: 7 });
        const onPublished = vi.fn();
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={onPublished} />);

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        await waitFor(() => expect(onPublished).toHaveBeenCalled());
        expect(onPublished.mock.calls[0][0]).toMatchObject({ publishedVersion: 7 });
    });
});

describe('PublishModal — the Nextcloud app menu', () => {
    const NC_MENU = /Show in the Nextcloud app menu/i;

    async function applyWithMenu(app, { tick = true } = {}) {
        const user = userEvent.setup();
        const onPublished = vi.fn();
        render(<PublishModal open app={app} onClose={vi.fn()} onPublished={onPublished} />);
        if (!app.isPublished) await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        const box = screen.getByRole('checkbox', { name: NC_MENU });
        if (box.checked !== tick) await user.click(box);
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(onPublished).toHaveBeenCalled());
        return onPublished;
    }

    it('ticking the box toggles the flag AFTER the publish, and says "reload Nextcloud" once the connector confirmed', async () => {
        const onPublished = await applyWithMenu(privateApp);
        expect(studioAppsApi.publish).toHaveBeenCalledTimes(1);
        expect(studioAppsApi.setNextcloudMenu).toHaveBeenCalledWith('app-1', true);
        // Order matters: enabling needs the published copy the publish just made.
        expect(studioAppsApi.setNextcloudMenu.mock.invocationCallOrder[0])
            .toBeGreaterThan(studioAppsApi.publish.mock.invocationCallOrder[0]);
        expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Added to the Nextcloud app menu — reload Nextcloud/));
        expect(onPublished.mock.calls[0][0]).toMatchObject({ nextcloudMenu: true });
    });

    it('promises only "within a few minutes" when the connector did not confirm', async () => {
        studioAppsApi.setNextcloudMenu.mockResolvedValue({ success: true, nextcloudMenu: true, ncConnected: true, ncSync: 'unreachable' });
        await applyWithMenu(privateApp);
        expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/within a few minutes/));
        expect(toast.success).not.toHaveBeenCalledWith(expect.stringMatching(/reload Nextcloud/));
    });

    it('says the icon waits for a paired Nextcloud when the org has none', async () => {
        studioAppsApi.setNextcloudMenu.mockResolvedValue({ success: true, nextcloudMenu: true, ncConnected: false, ncSync: 'not_connected' });
        await applyWithMenu(privateApp);
        expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/once your organization’s Nextcloud is connected/));
    });

    it('unticking on a published app removes the entry and says so', async () => {
        studioAppsApi.setNextcloudMenu.mockResolvedValue({ success: true, nextcloudMenu: false, ncConnected: true, ncSync: 'synced' });
        const onPublished = await applyWithMenu({ ...orgApp, nextcloudMenu: true }, { tick: false });
        expect(studioAppsApi.setNextcloudMenu).toHaveBeenCalledWith('app-1', false);
        expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Removed from the Nextcloud app menu — reload Nextcloud/));
        expect(onPublished.mock.calls[0][0]).toMatchObject({ nextcloudMenu: false });
    });

    it('leaves the flag alone when it did not change', async () => {
        await applyWithMenu({ ...orgApp, nextcloudMenu: true }, { tick: true });
        expect(studioAppsApi.setNextcloudMenu).not.toHaveBeenCalled();
    });

    it('never touches the flag on unpublish — the connector drops the icon via the published filter', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockResolvedValue({ success: true, isPublished: false, sharedGroups: [] });
        const onPublished = vi.fn();
        render(<PublishModal open app={{ ...orgApp, nextcloudMenu: true }} onClose={vi.fn()} onPublished={onPublished} />);
        await user.click(screen.getByRole('radio', { name: /Private/i }));
        await user.click(screen.getByRole('button', { name: 'Make private' }));
        await waitFor(() => expect(onPublished).toHaveBeenCalled());
        expect(studioAppsApi.setNextcloudMenu).not.toHaveBeenCalled();
    });

    it('a failed toggle reports itself and does not undo the publish', async () => {
        studioAppsApi.setNextcloudMenu.mockRejectedValue(new Error('Nope'));
        const onPublished = await applyWithMenu(privateApp);
        expect(toast.error).toHaveBeenCalledWith('Nope');
        expect(onPublished.mock.calls[0][0]).toMatchObject({ isPublished: true, nextcloudMenu: false });
    });
});

describe('PublishModal — what the audience gets, not just what it can open', () => {
    it('names the tables an org-wide publish opens to everyone', async () => {
        const user = userEvent.setup();
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe(
            'Everyone in your organisation will be able to see, add, edit and delete every row in Absences and Employees.',
        );
    });

    it('narrows the sentence when the tables are held back, and lists what stays shut', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({
            tables: [
                { ...TABLES[0], access: { default: 'owner', roles: {}, rowFilters: {} } },
                { ...TABLES[1], access: { default: 'none', roles: {}, rowFilters: {} } },
            ],
        }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe(
            'Everyone in your organisation will be able to add rows, and see, edit and delete only the rows '
            + 'they added themselves in Absences. They will not be able to open Employees.',
        );
    });

    it('says a row rule narrows it, and never claims the rule holds back adding', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({
            tables: [{ ...TABLES[0], access: { default: 'app', roles: {}, rowFilters: { app: 'record.created_by == viewer.id' } } }],
        }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe(
            'Everyone in your organisation will be able to add rows, and see, edit and delete only the rows '
            + 'your row rule allows in Absences.',
        );
    });

    it('gives the groups that were mapped to another role their own sentence', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({
            tables: [{ ...TABLES[0], access: { default: 'app', roles: { manager: { read: 'all', create: false, update: 'none', delete: 'none' } }, rowFilters: {} } }],
            roleMapping: { default: 'app', byGroup: { g1: 'manager' } },
        }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe(
            'Everyone in your organisation except Sales will be able to see, add, edit and delete every row in Absences. '
            + 'People in Sales will be able to see every row in Absences.',
        );
    });

    it('describes only the groups that were picked', async () => {
        const user = userEvent.setup();
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Specific groups/i }));
        expect(impactText()).toBe('Pick the groups above to see what they will be able to reach.');

        await user.click(screen.getByRole('checkbox', { name: 'Sales' }));
        expect(impactText()).toBe(
            'Everyone in Sales will be able to see, add, edit and delete every row in Absences and Employees.',
        );
    });

    it('warns that a group outside the picked ones still hands out its own access', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({
            tables: [{ ...TABLES[0], access: { default: 'owner', roles: { manager: { read: 'all', create: true, update: 'all', delete: 'all' } }, rowFilters: {} } }],
            roleMapping: { default: 'app', byGroup: { g2: 'manager' } },
        }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Specific groups/i }));
        await user.click(screen.getByRole('checkbox', { name: 'Sales' }));

        expect(impactText()).toBe(
            'Everyone in Sales will be able to add rows, and see, edit and delete only the rows they added themselves in Absences. '
            + 'Anyone you share with who is also in Engineering may be able to see, add, edit and delete every row in Absences.',
        );
    });

    it('does not promise access to tables the app never gave an access rule', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({
            tables: [{ id: 'tbl_1', key: 'absences', name: 'Absences', fields: [] }],
        }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe('Everyone in your organisation will not be able to reach any information in this app.');
    });

    it('adds the outside sources readers reach as the owner, whatever their role', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({
            tables: [{ ...TABLES[0], access: { default: 'none', roles: {}, rowFilters: {} } }],
            connectors: [
                { id: 'conn_1', kind: 'integration_tool', name: 'Recent emails' },
                { id: 'conn_2', kind: 'integration_tool', name: 'My calendar', runAs: 'viewer' },
            ],
        }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe(
            'Everyone in your organisation will not be able to reach any information in this app. '
            + 'Anyone who can open the app can also fetch live data as you through Recent emails, '
            + 'whichever role they land on.',
        );
    });

    it('does not call an app with no tables harmless when it fetches outside data', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({
            tables: [],
            connectors: [{ id: 'conn_1', kind: 'rest', name: 'Price list' }],
        }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe(
            'This app has no tables of its own, so there are no stored rows to share. '
            + 'Anyone who can open the app can also fetch live data as you through Price list, '
            + 'whichever role they land on.',
        );
    });

    it('reassures for a private draft', async () => {
        const user = userEvent.setup();
        render(<PublishModal open app={orgApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Private/i }));

        expect(impactText()).toBe('Nobody else can open this app, so nobody else can reach the information in its tables.');
    });

});

describe('PublishModal — when there is no data model to describe', () => {
    it('says plainly that it could not check, rather than implying safety', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({ model: null, tables: [], hasModel: false, isError: true }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toContain('We could not check what this would share');
    });

    it('waits for the data model instead of guessing while it loads', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({ model: null, tables: [], hasModel: false, isLoading: true }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe('Checking what this would share…');
    });

    it('says there is nothing stored to share when the app has no tables', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({ model: null, tables: [], hasModel: false }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe('This app has no tables of its own, so there are no stored rows to share.');
    });

    it('leaves an audience with no role empty-handed', async () => {
        const user = userEvent.setup();
        useAppRoles.mockReturnValue(access({ roleMapping: { default: '', byGroup: {} } }));
        render(<PublishModal open app={privateApp} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));

        expect(impactText()).toBe('Everyone in your organisation will not be able to reach any information in this app.');
    });
});

describe('PublishModal — a publish the server refuses', () => {
    it('keeps the modal open and lists every message with its hint', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_BUTTON, ERR_NO_PATH] }));
        const onClose = vi.fn();
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={onClose} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        await screen.findByText('2 things to fix before publishing');
        expect(screen.getByText(ERR_BUTTON.message)).toBeInTheDocument();
        expect(screen.getByText(ERR_BUTTON.hint)).toBeInTheDocument();
        expect(screen.getByText(ERR_NO_PATH.message)).toBeInTheDocument();
        expect(screen.getByText(ERR_NO_PATH.hint)).toBeInTheDocument();
        // The dead end is gone: no toast, and the modal is still there to act in.
        expect(toast.error).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('a refusal of an app that is not live names no version readers still see, and keeps Publish off with the reason', async () => {
        const user = userEvent.setup();
        const scrolled = vi.fn();
        Element.prototype.scrollIntoView = scrolled;
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_NO_PATH] }));
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        await screen.findByText('Nothing was published: the app is not live, so nobody else can open it.');
        // The list is brought to the person: it stands at the top, the button at the foot.
        expect(scrolled).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/they still see the version you published last/)).toBeNull();
        // The same draft would be refused again: the button says so where the person looks.
        expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
        expect(screen.getByText('Publishing was refused for what is listed at the top (1): fix it in the app first.')).toBeInTheDocument();
        expect(studioAppsApi.publish).toHaveBeenCalledTimes(1);
    });

    it('counts in the singular for one blocker', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_NO_PATH] }));
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        await screen.findByText('1 thing to fix before publishing');
    });

    it('separates warnings from blockers and says they do not block publishing', async () => {
        const user = userEvent.setup();
        const warning = {
            code: 'binding.table_unset', severity: 'warning', path: 'screens[1].sections[0]',
            message: 'One list has no table picked yet.', hint: 'Connect it before publishing.',
        };
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_NO_PATH], warnings: [warning] }));
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        await screen.findByText('1 thing to fix before publishing');
        expect(screen.getByText('1 thing worth a look')).toBeInTheDocument();
        expect(screen.getByText('These do not stop you publishing.')).toBeInTheDocument();
        expect(screen.getByText(warning.message)).toBeInTheDocument();
    });

    it('"Show me" resolves the path to the deepest node and reveals it on its page', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_BUTTON] }));
        const onRevealNode = vi.fn();
        const onClose = vi.fn();
        render(
            <PublishModal
                open
                app={privateApp}
                definition={DEFINITION}
                onClose={onClose}
                onPublished={vi.fn()}
                onRevealNode={onRevealNode}
            />,
        );

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        const showMe = await screen.findByRole('button', { name: 'Show me' });
        expect(screen.getByText('on “Overview”')).toBeInTheDocument();
        await user.click(showMe);
        expect(onRevealNode).toHaveBeenCalledWith({ nodeId: 'cmp_inner', screenId: 'scr_home' });
        expect(onClose).toHaveBeenCalled();
    });

    it('offers no "Show me" for a path that addresses no page, or with no handler wired', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_NO_PATH] }));
        const { unmount } = render(
            <PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} onRevealNode={vi.fn()} />,
        );
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await screen.findByText(ERR_NO_PATH.message);
        expect(screen.queryByRole('button', { name: 'Show me' })).toBeNull();
        unmount();

        // Resolvable path, but the chrome passed no reveal handler → no dead button.
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_BUTTON] }));
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await screen.findByText(ERR_BUTTON.message);
        expect(screen.queryByRole('button', { name: 'Show me' })).toBeNull();
    });

    it('falls back to the stored app definition when the chrome passes none', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_BUTTON] }));
        const onRevealNode = vi.fn();
        render(
            <PublishModal
                open
                app={{ ...privateApp, definition: DEFINITION }}
                onClose={vi.fn()}
                onPublished={vi.fn()}
                onRevealNode={onRevealNode}
            />,
        );
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await user.click(await screen.findByRole('button', { name: 'Show me' }));
        expect(onRevealNode).toHaveBeenCalledWith({ nodeId: 'cmp_inner', screenId: 'scr_home' });
    });

    it('drops the list when the user picks a different audience, and on the next attempt', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockRejectedValue(rejection({ errors: [ERR_NO_PATH] }));
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await screen.findByText(ERR_NO_PATH.message);

        await user.click(screen.getByRole('radio', { name: /Private/i }));
        expect(screen.queryByText(ERR_NO_PATH.message)).toBeNull();

        // A retry that succeeds leaves nothing behind either.
        studioAppsApi.publish.mockResolvedValue({ success: true, isPublished: true, sharedGroups: [] });
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(screen.queryByText(ERR_NO_PATH.message)).toBeNull();
    });

    it('still toasts when the failure is not a 422 list', async () => {
        const user = userEvent.setup();
        const err = new Error('Server unavailable');
        err.status = 500;
        studioAppsApi.publish.mockRejectedValue(err);
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);

        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Server unavailable'));
        expect(screen.queryByText(/to fix before publishing/)).toBeNull();
    });
});

/**
 * The publish gate only refuses what it can prove statically. What a
 * hand-builder actually gets wrong — a list bound to an empty table, a screen
 * that is blank for everyone but them, a save step writing a renamed column —
 * is only visible by executing the bindings. The server has done that since
 * Wave 4 (appDryRun); until now only the AI builder could ask for it.
 */
describe('PublishModal — checking the app before anyone else has to', () => {
    const check = () => fireEvent.click(screen.getByRole('button', { name: /check this app/i }));

    it('says so plainly when everything works', async () => {
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        check();
        await waitFor(() => expect(studioAppsApi.checkApp).toHaveBeenCalledWith('app-1'));
        expect(await screen.findByText(/every step checks out/i)).toBeTruthy();
    });

    it('reports a binding that could not load as broken', async () => {
        studioAppsApi.checkApp.mockResolvedValue({
            ok: false,
            static: { errors: [], warnings: [] },
            bindings: [{ nodeId: 'cmp_grid', prop: 'rows', kind: 'records', ok: false, error: 'no such table: orders' }],
            roleFindings: [], actions: [], emptyTables: [],
        });
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        check();
        expect(await screen.findByText(/could not load its data/i)).toBeTruthy();
        expect(screen.getByText(/no such table: orders/)).toBeTruthy();
    });

    /**
     * Zero rows must never read as a failure — an unseeded demo table is normal
     * and does not block a publish. It is still worth saying, because a list
     * that renders empty looks broken to whoever opens the app.
     */
    it('treats an empty table as worth a look, not as broken', async () => {
        studioAppsApi.checkApp.mockResolvedValue({
            ok: true,
            static: { errors: [], warnings: [] },
            bindings: [{ nodeId: 'cmp_grid', prop: 'rows', kind: 'records', ok: true, rowCount: 0 }],
            roleFindings: [], actions: [], emptyTables: ['tbl_1'],
        });
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        check();
        expect(await screen.findByText(/found no rows/i)).toBeTruthy();
        expect(screen.getByText(/worth a look/i)).toBeTruthy();
        expect(screen.queryByText(/are broken|is broken/i)).toBeNull();
    });

    it('warns that a role would see an empty screen', async () => {
        studioAppsApi.checkApp.mockResolvedValue({
            ok: true,
            static: { errors: [], warnings: [] },
            bindings: [],
            roleFindings: [{ role: 'member', nodeId: 'cmp_grid', prop: 'rows', kind: 'records', ok: true, rowCount: 0 }],
            actions: [], emptyTables: [],
        });
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        check();
        expect(await screen.findByText(/“member” role would see nothing/i)).toBeTruthy();
    });

    it('reports a step that writes a column that is not there', async () => {
        studioAppsApi.checkApp.mockResolvedValue({
            ok: true,
            static: { errors: [], warnings: [] },
            bindings: [], roleFindings: [],
            actions: [{ actionId: 'act_save', step: 'create_record', ok: false, errors: ['unknown field "amount_due"'] }],
            emptyTables: [],
        });
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        check();
        expect(await screen.findByText(/cannot run: create_record/i)).toBeTruthy();
        expect(screen.getByText(/unknown field "amount_due"/)).toBeTruthy();
    });

    /**
     * The dry run names the COMPONENT it executed, not a validator path, so
     * "Show me" has to work from an id too — otherwise the one finding that
     * points at a real node on screen is the one you cannot jump to.
     */
    it('jumps to the component a dry-run finding names', async () => {
        const user = userEvent.setup();
        studioAppsApi.checkApp.mockResolvedValue({
            ok: false,
            static: { errors: [], warnings: [] },
            bindings: [{ nodeId: 'cmp_inner', prop: 'rows', kind: 'records', ok: false, error: 'boom' }],
            roleFindings: [], actions: [], emptyTables: [],
        });
        const onRevealNode = vi.fn();
        const onClose = vi.fn();
        render(
            <PublishModal
                open app={privateApp} definition={DEFINITION}
                onClose={onClose} onPublished={vi.fn()} onRevealNode={onRevealNode}
            />,
        );
        check();
        await user.click(await screen.findByRole('button', { name: 'Show me' }));
        expect(onRevealNode).toHaveBeenCalledWith({ nodeId: 'cmp_inner', screenId: 'scr_home' });
    });

    it('surfaces a static error the same way the refused publish does', async () => {
        studioAppsApi.checkApp.mockResolvedValue({
            ok: false,
            static: { errors: [ERR_BUTTON], warnings: [] },
            bindings: [], roleFindings: [], actions: [], emptyTables: [],
        });
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        check();
        expect(await screen.findByText(ERR_BUTTON.message)).toBeTruthy();
        expect(screen.getByText(ERR_BUTTON.hint)).toBeTruthy();
    });

    it('does not publish anything just because you checked', async () => {
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        check();
        await waitFor(() => expect(studioAppsApi.checkApp).toHaveBeenCalled());
        expect(studioAppsApi.publish).not.toHaveBeenCalled();
    });
});

describe('PublishModal — the check before publication', () => {
    const goLiveView = {
        outcome: 'needs_second_person', sentence: 'A second builder must acknowledge that Sales now reads every order.',
        policy: { policy: 'block', source: 'app', defaultPolicy: 'warn', orgMinimum: null, appPolicy: 'block' },
        exempt: false, fingerprint: 'fp', lines: [{ key: 'table_wider:sales:orders.read', code: 'table_wider', need: 'ack', text: 'Sales now reads every order.' }],
        missingAcks: ['table_wider:sales:orders.read'], missingReasons: [], impact: { changes: [], typeChanges: [] }, round: null, tests: [],
    };

    it('a refusal shows the check in the same dialog; under block Publish is off, says why, and Publish anyway asks', async () => {
        const user = userEvent.setup();
        const err = Object.assign(new Error(goLiveView.sentence), { status: 409, body: { code: 'golive.needs_second_person', error: goLiveView.sentence, goLive: goLiveView } });
        studioAppsApi.publish.mockRejectedValue(err);
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        expect(await screen.findByTestId('golive-sentence')).toHaveTextContent(goLiveView.sentence);
        // No second tab to find it on: the check sits under the audience.
        expect(screen.queryByRole('tab', { name: /check/i })).toBeNull();
        const publish = screen.getByRole('button', { name: 'Publish' });
        expect(publish).toBeDisabled();
        expect(publish).toHaveAccessibleDescription(/A second person acknowledges the lines of the check first \(still open: 1\)/);
        expect(screen.getByRole('button', { name: 'Publish anyway…' })).toBeInTheDocument();
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('a refusal that asks an acknowledgement keeps Publish off until the line is acknowledged', async () => {
        const user = userEvent.setup();
        const view = { ...goLiveView, outcome: 'needs_ack', policy: { ...goLiveView.policy, policy: 'warn' } };
        const err = Object.assign(new Error(view.sentence), { status: 409, body: { code: 'golive.needs_ack', error: view.sentence, goLive: view } });
        studioAppsApi.publish.mockRejectedValueOnce(err);
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await screen.findByTestId('golive-sentence');
        expect(screen.getByRole('button', { name: 'Publish' })).toHaveAccessibleDescription('Acknowledge the lines of the check first. Still open: 1.');
        await user.click(screen.getByRole('checkbox', { name: /Acknowledge/ }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(studioAppsApi.publish).toHaveBeenCalledTimes(2));
        expect(studioAppsApi.publish).toHaveBeenLastCalledWith('app-1', { isPublished: true, sharedGroups: [], expectedFingerprint: view.fingerprint, goLiveAcks: ['table_wider:sales:orders.read'] });
    });

    it('the primary button is Publish, and it is the last thing in the footer', () => {
        render(<PublishModal open app={orgApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        const publish = screen.getByRole('button', { name: 'Publish' });
        expect(publish.parentElement.lastElementChild).toBe(publish);
        expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    });

    it('a publication that waits for its check keeps the dialog on it: it runs, how far, and Close only', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockResolvedValue({ code: 'golive.pending', pending: true });
        const onClose = vi.fn();
        const onPublished = vi.fn();
        const onPending = vi.fn();
        const props = { open: true, app: privateApp, definition: DEFINITION, onClose, onPublished, onPending };
        const { rerender } = render(<PublishModal {...props} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(onPending).toHaveBeenCalledTimes(1));
        expect(onPublished).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        expect(studioAppsApi.publish).toHaveBeenCalledWith('app-1', { isPublished: true, sharedGroups: [] });

        // The header follows it and hands its state back to the dialog.
        rerender(<PublishModal {...props} pending={{ following: true, status: null, round: { running: true, done: 2, total: 5, startedAt: null } }} />);
        expect(screen.getByTestId('publish-pending-panel')).toHaveTextContent('The check runs. The app is published by itself as soon as it is green.');
        expect(screen.getByTestId('publish-pending-panel')).toHaveTextContent('2 of 5 tests done.');
        expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

        // It ended: the dialog says how.
        rerender(<PublishModal {...props} pending={{ following: false, status: { state: 'refused', since: '', endedAt: '', text: 'The app was not published. A test failed.', msg: { key: 'x.unknown', values: {} } }, round: null }} />);
        expect(screen.getByTestId('publish-pending-end')).toHaveTextContent('The app was not published. A test failed.');
    });

    it('a publication that waits keeps the Nextcloud menu choice for when it goes live; an end seen is cleared on close and after a publish', async () => {
        const user = userEvent.setup();
        studioAppsApi.publish.mockResolvedValueOnce({ code: 'golive.pending', pending: true });
        const onPending = vi.fn();
        const onPendingSeen = vi.fn();
        const ended = { following: false, status: { state: 'refused', since: '', endedAt: '', text: 'The app was not published. A test failed.', msg: { key: 'x.unknown' } }, round: null };
        const { unmount } = render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} onPending={onPending} onPendingSeen={onPendingSeen} pending={ended} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('checkbox', { name: /Show in the Nextcloud app menu/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(onPending).toHaveBeenCalledTimes(1));
        expect(studioAppsApi.setNextcloudMenu).not.toHaveBeenCalled();
        await onPending.mock.calls[0][0].onPublished();
        expect(studioAppsApi.setNextcloudMenu).toHaveBeenCalledWith('app-1', true);
        // The dialog showed how the earlier publication ended: closing it is having seen it.
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onPendingSeen).toHaveBeenCalledTimes(1);
        unmount();
        // A publication that goes through clears it too.
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} onPendingSeen={onPendingSeen} pending={ended} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(onPendingSeen).toHaveBeenCalledTimes(2));
    });

    it('a refusal that carries its sentence as a key is said in the person\'s language, not the server\'s English', async () => {
        const user = userEvent.setup();
        // Not a refusal for the code (that one has its own sentence and button, PublishModal.codeRefusal.test.tsx).
        const body = { code: 'app.refused', error: 'Server English.', msgs: [{ key: 'studio_golive.reason_fix' }] };
        studioAppsApi.publish.mockRejectedValue(Object.assign(new Error(body.error), { status: 409, body }));
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Fix what the check names first.'));
    });

    it('a save before publishing that fails says it in the editor\'s sentence, with Try again', async () => {
        const user = userEvent.setup();
        const onFlush = vi.fn()
            .mockResolvedValueOnce({ ok: false, error: 'HTTP 500: internal', kind: 'server' })
            .mockResolvedValueOnce({ ok: true });
        render(<PublishModal open app={privateApp} definition={DEFINITION} onClose={vi.fn()} onPublished={vi.fn()} onFlush={onFlush} />);
        await user.click(screen.getByRole('radio', { name: /Entire organization/i }));
        await user.click(screen.getByRole('button', { name: 'Publish' }));
        const line = await screen.findByTestId('publish-not-saved');
        expect(line).not.toHaveTextContent('HTTP 500');
        expect(studioAppsApi.publish).not.toHaveBeenCalled();
        await user.click(within(line).getByRole('button', { name: 'Try again' }));
        await waitFor(() => expect(studioAppsApi.publish).toHaveBeenCalledTimes(1));
    });
});
