import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { catalogEntry, fakeBackend, tool } from '@/test/mcpLibraryKit';
import { withQueryClient } from '@/test/queryWrapper';
import SetupGuide from './SetupGuide';

const fetchMock = vi.fn();
afterEach(() => vi.unstubAllGlobals());

const ADMIN = '/api/mcp-library/org/guide';
const MEMBER = '/api/mcp-library/me/srv%2Fdraw/guide';
const answer = { kind: 'ai', steps: ['Start with one group.'], suggestions: [], web: 'off', sources: [] };
let api: ReturnType<typeof fakeBackend>;
beforeEach(() => {
    api = fakeBackend(fetchMock);
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => fetchMock(new URL(input, location.href).pathname, init));
    api.on('POST', ADMIN, { body: answer });
});

const open = () => screen.getByRole('button', { name: /AI help/ });
const ask = () => screen.getByRole('button', { name: 'Ask AI' });

it('makes no background request and refuses secret-like text before any request', async () => {
    const user = userEvent.setup();
    render(withQueryClient(<SetupGuide topic="key" catalogId="github" />));
    expect(api.sent).toEqual([]);
    await user.click(open());
    const input = screen.getByRole('textbox');
    await user.type(input, 'github_pat_123456789');
    expect(screen.getByRole('alert')).toHaveTextContent(/Remove keys/);
    expect(ask()).toBeDisabled();
    await user.keyboard('{Enter}');
    expect(api.sent).toEqual([]);
    await user.click(open());
    await user.click(open());
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
});

it('sends counts and a problem category without tool data, addresses or raw errors', async () => {
    const user = userEvent.setup();
    const tools = [tool('private_id', { hasApp: true, readOnly: true }), tool('change'), tool('both', { readOnly: true, destructive: true })];
    render(withQueryClient(<SetupGuide topic="problem" tools={tools} selected={1} problem="connect_auth_failed_internal_message" />));
    await user.click(open());
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox'), 'What now?{Enter}');
    expect(await screen.findByText(answer.steps[0])).toBeVisible();
    expect(api.bodies('POST', ADMIN)).toEqual([{
        topic: 'problem', question: 'What now?', locale: 'en', problem: 'sign_in', webSearch: false,
        counts: { read: 1, other: 2, selected: 1, apps: 1 },
    }]);
});

it('looks up official sources only on request, leaving member identity and provider selection to the server', async () => {
    const user = userEvent.setup();
    const source = { url: 'https://draw.io/help', title: 'Help with diagrams' };
    api.on('POST', MEMBER, { body: { ...answer, web: 'used', sources: [source] } });
    render(withQueryClient(<SetupGuide memberServerId="srv/draw" catalogId="drawio" topic="use" />));
    await user.click(open());
    await user.click(screen.getByRole('checkbox', { name: /Search current/ }));
    expect(api.sent).toEqual([]);
    await user.click(ask());
    const link = await screen.findByRole('link', { name: source.title });
    expect(link).toHaveAttribute('href', source.url);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(api.bodies('POST', MEMBER)).toEqual([{ locale: 'en', topic: 'use', webSearch: true }]);
    expect(api.sent).toHaveLength(1);
});

it('suggestions are limited to allowed services and wait for an explicit choice', async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    const choices = [catalogEntry(), catalogEntry({ id: 'hidden', name: 'Restricted', allowed: false })];
    api.on('POST', ADMIN, { body: { ...answer, suggestions: ['linear', 'hidden', 'unknown'] } });
    render(withQueryClient(<SetupGuide topic="choose" choices={choices} onPick={pick} />));
    await user.click(open());
    await user.type(screen.getByRole('textbox'), 'Track projects');
    await user.click(ask());
    const suggestion = await screen.findByRole('button', { name: /Set up Linear/ });
    expect(screen.getAllByRole('button', { name: /Set up/ })).toHaveLength(1);
    expect(pick).not.toHaveBeenCalled();
    await user.click(suggestion);
    expect(pick).toHaveBeenCalledWith(choices[0]);
    expect(api.sent).toHaveLength(1);
});

it('keeps local guidance and an official link when the AI request fails, without replay or provider details', async () => {
    const user = userEvent.setup();
    api.on('POST', ADMIN, { status: 503, body: { error: 'private adapter detail' } });
    render(withQueryClient(<SetupGuide topic="key" catalogId="linear" docsUrl="https://linear.app/docs" />));
    await user.click(open());
    await user.click(ask());
    expect(await screen.findByText(/AI help is unavailable/)).toBeVisible();
    expect(screen.getByText(/Open the provider/)).toBeVisible();
    expect(screen.getByRole('link', { name: /official guide/ })).toHaveAttribute('href', 'https://linear.app/docs');
    expect(screen.queryByText(/adapter detail/)).toBeNull();
    expect(api.sent).toHaveLength(1);
});
