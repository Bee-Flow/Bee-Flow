import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeFakeApi } from '@/components/projects/workspace/workspaceTestApi';
import { withQueryClient } from '@/test/queryWrapper';
import HelpPage from './HelpPage';

// Help, a page of its own: the organisation's contact, or "Report a problem"
// in that place when none is named; the Learning Center; the Bee Flow support inbox on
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
    <HelpPage isSelfHosted canEditContact={false} showLearn={false} onOpenLearn={vi.fn()} {...over} />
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

    it('opens the Learning Center from its block, only where it opens', async () => {
        serve('IT desk');
        const onOpenLearn = vi.fn();
        const user = userEvent.setup();
        const { rerender } = render(withQueryClient(page({ showLearn: false, onOpenLearn })));
        expect(screen.queryByTestId('help-open-learning')).toBeNull();
        rerender(withQueryClient(page({ showLearn: true, onOpenLearn })));
        await user.click(screen.getByRole('button', { name: 'Open the Learning Center' }));
        expect(onOpenLearn).toHaveBeenCalledTimes(1);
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
});
