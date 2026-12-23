// The install wizard: connect (and prove it), choose tools, choose access,
// install. What is pinned is the contract with the server: the probe asks
// about exactly what will be installed (a library id, never an address it
// could be pointed elsewhere with), a changed key needs a new check, and the
// install body carries the choices of every step.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { CatalogEntry } from '../../api/queries/mcpLibrary';
import {
    catalogEntry, fakeBackend, GROUPS, installedServer, tool,
} from '@/test/mcpLibraryKit';
import { withQueryClient } from '@/test/queryWrapper';
import InstallWizard from './InstallWizard';

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('../../utils/helpers', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    API_BASE: '',
    authFetch: fetchMock,
}));

const PROBE = '/api/mcp-library/org/probe';
const INSTALL = '/api/mcp-library/org/servers';
const TOOLS = [
    tool('list_issues', { readOnly: true }),
    tool('create_issue', { readOnly: false }),
    tool('delete_issue', { readOnly: false, destructive: true }),
];

let api: ReturnType<typeof fakeBackend>;
beforeEach(() => {
    api = fakeBackend(fetchMock);
    api.on('POST', PROBE, { body: { url: 'https://mcp.linear.app/mcp', tools: TOOLS, warnings: [] } });
    api.on('POST', INSTALL, { body: { server: installedServer({ id: 'srv-linear', name: 'Linear', catalogId: 'linear', enabledToolCount: 2 }) } });
});

function renderWizard(entry: CatalogEntry | null = catalogEntry()) {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onOpenInstalled = vi.fn();
    render(withQueryClient(<InstallWizard entry={entry} groups={GROUPS} onClose={onClose} onOpenInstalled={onOpenInstalled} />));
    return { user, onClose, onOpenInstalled };
}

type User = ReturnType<typeof userEvent.setup>;
const next = () => screen.getByRole('button', { name: 'Next' });
const checkConnection = () => screen.getByRole('button', { name: 'Check connection' });

/** Step 1 for the Linear entry: paste the key and pass the check. */
async function connect(user: User, key = 'lin_api_123') {
    await user.type(screen.getByLabelText('Linear API key'), key);
    await user.click(checkConnection());
    await screen.findByText(/^Connected · /);
}

it('step 1 of a library entry: the official endpoint is fixed, and Next waits for a passing check', async () => {
    const { user } = renderWizard();
    const dialog = screen.getByRole('dialog', { name: 'Add Linear' });
    expect(dialog).toHaveTextContent('Step 1 of 3 · Connect');
    expect(dialog).toHaveTextContent('When you use Linear, Bee Flow sends the information needed for that action to mcp.linear.app.');
    expect(screen.queryByLabelText('Server address')).not.toBeInTheDocument();
    expect(next()).toBeDisabled();

    await user.type(screen.getByLabelText('Linear API key'), '  lin_api_123  ');
    expect(next()).toBeDisabled();
    await user.click(checkConnection());

    expect(await screen.findByRole('status')).toHaveTextContent('Connected · 3 actions');
    expect(next()).toBeEnabled();
    // The library id and the (trimmed) key: no url, no auth style to override.
    expect(api.bodies('POST', PROBE)).toEqual([{ catalogId: 'linear', credential: 'lin_api_123' }]);
});

it('a key changed after a passing check takes Next away again; the checked key brings it back without a new probe', async () => {
    const { user } = renderWizard();
    await connect(user);
    expect(next()).toBeEnabled();

    await user.type(screen.getByLabelText('Linear API key'), 'X');
    expect(next()).toBeDisabled();
    expect(screen.queryByText(/^Connected · /)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Linear API key'), '{Backspace}');
    expect(next()).toBeEnabled();
    expect(api.bodies('POST', PROBE)).toHaveLength(1);
});

it('a refused key shows the translated sentence for its code, and Next stays off', async () => {
    api.on('POST', PROBE, { status: 422, body: { error: 'Upstream answered 401 Unauthorized.', code: 'connect_auth_failed' } });
    const { user } = renderWizard();
    await user.type(screen.getByLabelText('Linear API key'), 'wrong');
    await user.click(checkConnection());

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The server refused the key. Check that it is correct and has the right permissions.');
    expect(alert).not.toHaveTextContent('401');
    expect(next()).toBeDisabled();
});

it('a failure without a known code shows the server\'s own sentence', async () => {
    api.on('POST', PROBE, { status: 502, body: { error: 'Linear is down for maintenance.' } });
    const { user } = renderWizard();
    await user.type(screen.getByLabelText('Linear API key'), 'k');
    await user.click(checkConnection());
    expect(await screen.findByRole('alert')).toHaveTextContent('Linear is down for maintenance.');
    // A probe is never replayed behind the admin's back.
    expect(api.bodies('POST', PROBE)).toHaveLength(1);
});

it('keeps the key personal and preselects only tools with unambiguous read hints', async () => {
    const { user } = renderWizard();
    expect(screen.getByRole('radio', { name: /^Everyone uses their own key/ })).toHaveAttribute('aria-checked', 'true');
    await connect(user);
    await user.click(next());

    expect(screen.getByRole('dialog')).toHaveTextContent('Step 2 of 3 · Actions');
    expect(screen.getByRole('checkbox', { name: /^list_issues/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^create_issue/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^delete_issue/ })).not.toBeChecked();
    expect(screen.getByText('1 of 3 switched on')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'None' }));
    expect(next()).toBeDisabled();
});

it('step 3 with groups needs at least one group; Install posts every choice; the last step says it is ready', async () => {
    const { user, onOpenInstalled } = renderWizard();
    await user.click(screen.getByRole('radio', { name: /^One key for everyone/ }));
    await connect(user);
    await user.click(next());
    await user.click(screen.getByRole('checkbox', { name: /^create_issue/ }));
    await user.click(next());
    expect(screen.getByRole('dialog')).toHaveTextContent('Step 3 of 3 · Access');

    const install = screen.getByRole('button', { name: 'Install' });
    expect(screen.getByRole('radio', { name: /^Specific groups/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/These actions may make changes/)).toHaveTextContent('create_issue');
    expect(install).toBeDisabled();
    expect(screen.getByText('Pick at least one group.')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Engineering' }));
    expect(install).toBeEnabled();
    expect(screen.getByText('2 actions switched on')).toBeInTheDocument();

    await user.click(install);
    expect(await screen.findByText('Linear is ready')).toBeInTheDocument();
    expect(screen.getByText('2 actions are now available in the chats and agents of the people you chose.')).toBeInTheDocument();
    expect(api.bodies('POST', INSTALL)).toEqual([{
        catalogId: 'linear',
        credential: 'lin_api_123',
        credentialMode: 'shared',
        tools: ['list_issues', 'create_issue'],
        access: { mode: 'groups', groupIds: ['g-eng'] },
    }]);
    await user.click(screen.getByRole('button', { name: 'Open server' }));
    expect(onOpenInstalled).toHaveBeenCalledWith(expect.objectContaining({ id: 'srv-linear' }));
});

it('a refused install stays on the access step with the reason', async () => {
    api.on('POST', INSTALL, { status: 403, body: { error: 'Not allowed.', code: 'policy_not_official' } });
    const { user } = renderWizard();
    await connect(user);
    await user.click(next());
    await user.click(next());
    await user.click(screen.getByRole('radio', { name: /^Everyone in the organisation/ }));
    await user.click(screen.getByRole('button', { name: 'Install' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only the official servers in the library can be installed on this server.');
    expect(screen.getByRole('dialog')).toHaveTextContent('Step 3 of 3 · Access');
});

it('a self-hosted library entry asks for its address and sends it with the library id', async () => {
    const entry = catalogEntry({ id: 'gitlab_self', name: 'GitLab', url: 'https://gitlab.example.com/api/v4/mcp', host: null, selfHosted: true, credential: { key: 'TOKEN', label: 'GitLab token', help: null, helpUrl: null } });
    const { user } = renderWizard(entry);
    const address = screen.getByLabelText('Server address');
    expect(address).toHaveAttribute('placeholder', 'https://gitlab.example.com/api/v4/mcp');
    await user.type(address, 'https://gitlab.acme.example/api/v4/mcp');
    await user.type(screen.getByLabelText('GitLab token'), 'glpat');
    await user.click(checkConnection());
    await screen.findByText(/^Connected · /);
    expect(api.bodies('POST', PROBE)).toEqual([{ catalogId: 'gitlab_self', url: 'https://gitlab.acme.example/api/v4/mcp', credential: 'glpat' }]);
});

/** Step 1 of a custom server with a key in a named header, each member's own. */
async function connectCustom(user: User) {
    await user.type(screen.getByLabelText('Name'), 'Support desk');
    await user.type(screen.getByLabelText('Server address'), 'https://mcp.desk.example/mcp');
    expect(screen.queryByLabelText('API key or token')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Key in a header' }));
    await user.type(screen.getByLabelText('Header name'), 'X-Api-Key');
    await user.click(screen.getByRole('radio', { name: /^Everyone uses their own key/ }));
    await user.type(screen.getByLabelText('API key or token'), 'desk-secret');
    await user.click(checkConnection());
    await screen.findByText(/^Connected · /);
}

it('a custom server sends its address and header auth, then installs under its own name with personal keys', async () => {
    api.on('POST', PROBE, { body: { url: 'https://mcp.desk.example/mcp', tools: [tool('search', { readOnly: true }), tool('reply', { readOnly: false })], warnings: [] } });
    api.on('POST', INSTALL, { body: { server: installedServer({ id: 'srv-desk', name: 'Support desk', credentialMode: 'personal', enabledToolCount: 2 }) } });
    const { user } = renderWizard(null);
    expect(screen.getByRole('dialog', { name: 'Connect a server' })).toBeInTheDocument();
    await connectCustom(user);

    const auth = { style: 'header', header: 'X-Api-Key' };
    expect(api.bodies('POST', PROBE)).toEqual([{ url: 'https://mcp.desk.example/mcp', auth, credential: 'desk-secret' }]);

    await user.click(next());
    await user.click(screen.getByRole('checkbox', { name: 'reply' }));
    await user.click(next());
    await user.click(screen.getByRole('radio', { name: /^Everyone in the organisation/ }));
    expect(screen.getByText('Every member connects their own key.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Install' }));

    expect(await screen.findByText('Support desk is ready')).toBeInTheDocument();
    expect(api.bodies('POST', INSTALL)).toEqual([{
        url: 'https://mcp.desk.example/mcp', auth, credential: 'desk-secret', name: 'Support desk',
        credentialMode: 'personal', tools: ['search', 'reply'], access: { mode: 'everyone' },
    }]);
    expect(screen.getByText(/as soon as they add their own key under Settings → Connections\./)).toBeInTheDocument();
});

// The done sentence has its own singular and plural (nOf), so one tool does
// not read "1 action are now available …".
it('with one tool the done step reads in the singular', async () => {
    api.on('POST', INSTALL, { body: { server: installedServer({ id: 'srv-linear', name: 'Linear', enabledToolCount: 1 }) } });
    const { user } = renderWizard();
    await connect(user);
    await user.click(next());
    await user.click(next());
    await user.click(screen.getByRole('radio', { name: /^Everyone in the organisation/ }));
    await user.click(screen.getByRole('button', { name: 'Install' }));
    await screen.findByText('Linear is ready');
    expect(screen.queryByText(/1 action are /)).not.toBeInTheDocument();
    expect(screen.getByText('1 action is now available in the chats and agents of the people you chose.')).toBeInTheDocument();
});

const signIn = '/api/mcp-library/org/oauth/notion_cloud/start';
const statusUrl = '/api/mcp-library/oauth/status';
const flowId = 'a'.repeat(43);
const providerUrl = 'https://mcp.notion.com/authorize?state=demo';
const notion = catalogEntry({
    id: 'notion_cloud', name: 'Notion', host: 'mcp.notion.com', url: 'https://mcp.notion.com/mcp',
    signIn: true, signInAvailable: true, credential: { key: 'token', label: 'Sign in with Notion', help: null, helpUrl: null },
});

it('signs in directly with the provider and sends only a session reference to check and install', async ctx => {
    const popup = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    ctx.onTestFinished(() => open.mockRestore());
    api.on('POST', signIn, { body: { flowId, url: providerUrl } });
    api.on('GET', statusUrl, { body: { flowId, state: 'approved' } });
    api.on('POST', INSTALL, { body: { server: installedServer({ signIn: true, name: 'Notion', catalogId: notion.id }) } });
    const { user } = renderWizard(notion);
    expect(checkConnection()).toBeDisabled();
    expect(screen.queryByRole('radio', { name: /One key for everyone/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign in with Notion' }));
    await screen.findByText('Signed in with your own account');
    expect(popup.opener).toBeNull();
    expect(popup.location.replace).toHaveBeenCalledWith(providerUrl);
    expect(next()).toBeDisabled();
    await user.click(checkConnection());
    await screen.findByText(/^Connected · /);
    expect(api.bodies('POST', PROBE)).toEqual([{ catalogId: notion.id, flowId }]);
    await user.click(next());
    await user.click(next());
    expect(screen.getByText(/Each person signs in/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Engineering' }));
    await user.click(screen.getByRole('button', { name: 'Install' }));
    await screen.findByText('Notion is ready');
    expect(api.bodies('POST', INSTALL)).toEqual([{
        catalogId: notion.id, flowId, credentialMode: 'personal', tools: ['list_issues'], access: { mode: 'groups', groupIds: ['g-eng'] },
    }]);
});

it('offers a safe link when the new tab is blocked and supports cancellation', async ctx => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    ctx.onTestFinished(() => open.mockRestore());
    api.on('POST', signIn, { body: { flowId, url: providerUrl } });
    api.on('GET', statusUrl, { body: { flowId, state: 'waiting' } });
    api.on('POST', '/api/mcp-library/oauth/cancel', { status: 204 });
    const { user } = renderWizard(notion);
    await user.click(screen.getByRole('button', { name: 'Sign in with Notion' }));
    const link = await screen.findByRole('link', { name: 'Open the sign-in page' });
    expect(link).toHaveAttribute('href', providerUrl);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await user.click(screen.getByRole('button', { name: 'Cancel sign-in' }));
    expect(api.bodies('POST', '/api/mcp-library/oauth/cancel')).toEqual([{ flowId }]);
    expect(checkConnection()).toBeDisabled();
});

it('does not continue with a different sign-in attempt or an unrecognised website', async ctx => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    ctx.onTestFinished(() => open.mockRestore());
    api.on('POST', signIn, { body: { flowId, url: providerUrl } });
    api.on('GET', statusUrl, { body: { flowId: 'other', state: 'approved' } });
    const { user } = renderWizard(notion);
    await user.click(screen.getByRole('button', { name: 'Sign in with Notion' }));
    await screen.findByText(/This sign-in has expired/);
    expect(checkConnection()).toBeDisabled();
    api.on('POST', signIn, { body: { flowId, url: 'https://wrong.example.org/' } });
    await user.click(screen.getByRole('button', { name: 'Sign in with Notion' }));
    await screen.findByText(/Sign-in did not finish/);
    expect(screen.queryByRole('link', { name: 'Open the sign-in page' })).not.toBeInTheDocument();
    expect(api.bodies('POST', PROBE)).toHaveLength(0);
});

it('accepts a separate sign-in website only when the reviewed service specifies it', async ctx => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    ctx.onTestFinished(() => open.mockRestore());
    const url = 'https://auth.monday.com/oauth2/authorize?state=demo';
    const route = '/api/mcp-library/org/oauth/monday_cloud/start';
    api.on('POST', route, { body: { flowId, url } });
    api.on('GET', statusUrl, { body: { flowId, state: 'waiting' } });
    const entry = catalogEntry({ ...notion, id: 'monday_cloud', name: 'monday.com', url: 'https://mcp.monday.com/mcp', host: 'mcp.monday.com' });
    const { user } = renderWizard(entry);
    await user.click(screen.getByRole('button', { name: 'Sign in with monday.com' }));
    expect(await screen.findByRole('link', { name: 'Open the sign-in page' })).toHaveAttribute('href', url);
});

it('binds Zenvoices sign-in and the connection check to the organisation address', async ctx => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    ctx.onTestFinished(() => open.mockRestore());
    const route = '/api/mcp-library/org/oauth/zenvoices/start';
    const url = 'https://app.zenvoices.com/mcp/example';
    api.on('POST', route, { body: { flowId, url: 'https://app.zenvoices.com/connect/authorize?state=demo' } });
    api.on('GET', statusUrl, { body: { flowId, state: 'approved' } });
    const { user } = renderWizard(catalogEntry({
        id: 'zenvoices', name: 'Zenvoices', organizationUrl: true, host: 'app.zenvoices.com',
        url: 'https://app.zenvoices.com/mcp', signIn: true, credential: null,
    }));
    const address = screen.getByLabelText('Server address');
    const login = () => screen.getByRole('button', { name: 'Sign in with Zenvoices' });
    expect(address).toHaveValue('');
    expect(login()).toBeDisabled();
    await user.click(address);
    await user.paste('https://other.example.com/mcp/example');
    expect(login()).toBeDisabled();
    await user.clear(address);
    await user.paste(url);
    await user.click(login());
    await screen.findByText('Signed in with your own account');
    expect(api.bodies('POST', route)).toEqual([expect.objectContaining({ url })]);
    await user.click(checkConnection());
    await screen.findByText(/^Connected · /);
    expect(api.bodies('POST', PROBE)).toEqual([{ catalogId: 'zenvoices', url, flowId }]);
    expect(next()).toBeEnabled();
    await user.type(address, '2');
    expect(login()).toBeEnabled();
    expect(checkConnection()).toBeDisabled();
    expect(next()).toBeDisabled();
});
