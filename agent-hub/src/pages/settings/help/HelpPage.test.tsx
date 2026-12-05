import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeFakeApi } from '@/components/projects/workspace/workspaceTestApi';
import { withQueryClient } from '@/test/queryWrapper';
import HelpPage from './HelpPage';

// Help, a page of its own: the organisation's contact, or "Report a problem"
// in that place when none is named; no Learning Center (it is behind More); the Bee Flow support inbox on
// cloud only; shortcuts; the version. The network is the seam.
const serve = (contact: string | null) => {
    const api = makeFakeApi({
        'GET /ai/help-contact': { contact },
        'PUT /ai/help-contact': (call: { body: { contact: string } }) => ({ contact: call.body.contact || null }),
        'GET /api/support/threads/mine': { threads: [] },
    });
    vi.stubGlobal('fetch', vi.fn(api.fetchImpl));
    return api;
};

const page = (over: Partial<React.ComponentProps<typeof HelpPage>> = {}) => (
    <HelpPage isSelfHosted canEditContact={false} {...over} />
);

afterEach(() => { vi.unstubAllGlobals(); });

describe('HelpPage', () => {
    it('shows the organisation\'s contact to a member, without an editor or a report button', async () => {
        serve('IT desk, ext. 200');
        render(withQueryClient(page()));
        expect(await screen.findByText('IT desk, ext. 200')).toBeInTheDocument();
        expect(screen.queryByTestId('help-contact-input')).toBeNull();
        expect(screen.queryByTestId('help-report-problem')).toBeNull();
    });

    it('puts "Report a problem" in the contact\'s place when none is named', async () => {
        serve(null);
        const user = userEvent.setup();
        render(withQueryClient(page()));
        await user.click(await screen.findByRole('button', { name: 'Report a problem' }));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('heads that place with what it is for: not the organisation, which named nobody', async () => {
        serve(null);
        render(withQueryClient(page()));
        expect(await screen.findByRole('heading', { name: 'Something not working?' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Ask your organisation' })).toBeNull();
    });

    it('lists the shortcuts a member can use', async () => {
        serve('IT desk');
        render(withQueryClient(page()));
        expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual(['Ctrl K', 'Ctrl Enter', 'Ctrl S', 'Esc']);
    });

    it('lets an organisation admin set the contact', async () => {
        const api = serve(null);
        const user = userEvent.setup();
        render(withQueryClient(page({ canEditContact: true })));
        await user.type(await screen.findByTestId('help-contact-input'), 'Ask Sam, ext. 12');
        await user.click(screen.getByTestId('help-contact-save'));
        await waitFor(() => expect(api.callsTo('PUT', '/ai/help-contact')).toHaveLength(1));
        expect(api.callsTo('PUT', '/ai/help-contact')[0].body).toEqual({ contact: 'Ask Sam, ext. 12' });
        expect(await screen.findByText('Ask Sam, ext. 12', { selector: '[data-testid="help-contact"]' })).toBeInTheDocument();
    });

    it('has no Learning Center block: that is behind More', async () => {
        serve('IT desk');
        render(withQueryClient(page()));
        expect(await screen.findByTestId('help-contact')).toBeInTheDocument();
        expect(screen.queryByTestId('help-open-learning')).toBeNull();
        expect(screen.queryByText('Learning Center')).toBeNull();
    });

    it('shows the Bee Flow support inbox on cloud only, and the shortcuts and version everywhere', async () => {
        serve('IT desk');
        const { unmount } = render(withQueryClient(page({ isSelfHosted: true })));
        expect(screen.queryByText('Bee Flow support')).toBeNull();
        expect(screen.getByText('Keyboard shortcuts')).toBeInTheDocument();
        expect(screen.getByTestId('help-version').textContent).toMatch(/^Version v?\d/);
        unmount();
        render(withQueryClient(page({ isSelfHosted: false })));
        expect(await screen.findByText('Bee Flow support')).toBeInTheDocument();
    });

    it('offers step-by-step guides under a Help heading, without a link to a documentation site', async () => {
        serve('IT desk');
        render(withQueryClient(page()));
        expect(screen.getByRole('heading', { name: 'Help' })).toBeInTheDocument();
        for (const id of ['chat', 'files', 'search', 'agents', 'cowork', 'documents', 'account', 'memory', 'connections']) {
            expect(screen.getByTestId(`help-topic-${id}`), id).toBeInTheDocument();
        }
        expect(within(screen.getByTestId('help-guide')).queryByRole('link')).toBeNull();
    });

    it('leaves out the guides about what this person does not have', async () => {
        serve('IT desk');
        render(withQueryClient(page()));
        for (const id of ['projects', 'tasks', 'meetings', 'approvals', 'studio', 'admin', 'own_agent']) {
            expect(screen.queryByTestId(`help-topic-${id}`), id).toBeNull();
        }
    });

    it('opens a guide on the picture of the menu with the row to click marked, then the steps', async () => {
        serve('IT desk');
        const user = userEvent.setup();
        render(withQueryClient(page()));
        await user.click(screen.getByTestId('help-topic-open-documents'));
        const body = screen.getByTestId('help-topic-body-documents');
        expect(within(body).getByText('In the menu, click Documents.')).toBeInTheDocument();
        const frame = within(body).getByTestId('help-picture-frame');
        expect(frame.querySelector('[data-help-target]')).toBe(within(frame).getByTestId('nav-documents'));
        expect(frame.querySelector('[data-tour]')).toBeNull();
        expect(within(body).getByText('Click New.')).toBeInTheDocument();
    });

    it('finds a guide by a word in its steps', async () => {
        serve('IT desk');
        const user = userEvent.setup();
        render(withQueryClient(page()));
        await user.type(screen.getByTestId('help-search'), 'password');
        expect(screen.getByTestId('help-topic-account')).toBeInTheDocument();
        expect(screen.queryByTestId('help-topic-chat')).toBeNull();
        await user.clear(screen.getByTestId('help-search'));
        await user.type(screen.getByTestId('help-search'), 'xyzzy');
        expect(screen.getByTestId('help-none')).toBeInTheDocument();
    });
});
