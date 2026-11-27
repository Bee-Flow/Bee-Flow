import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeApi } from '../../components/projects/workspace/workspaceTestApi';
import { withQueryClient } from '../../test/queryWrapper';
import SelfHostedHelpSection from './SelfHostedHelpSection';

// Help on a self-hosted install: the organisation's own contact for its
// members (its admins write it here) and the Learning Center.

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('../../utils/helpers', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    API_BASE: '',
    authFetch: fetchMock,
}));

const serve = (contact: string | null) => {
    const api = makeFakeApi({
        'GET /ai/help-contact': { contact },
        'PUT /ai/help-contact': (call: { body: { contact: string } }) => ({ contact: call.body.contact || null }),
    });
    fetchMock.mockImplementation(api.fetchImpl);
    return api;
};

beforeEach(() => { fetchMock.mockReset(); });

describe('SelfHostedHelpSection', () => {
    it('shows the organisation\'s contact to a member, without an editor', async () => {
        serve('IT desk, ext. 200');
        render(withQueryClient(<SelfHostedHelpSection showLearningLink={false} onOpenLearning={vi.fn()} canEditContact={false} />));
        expect(await screen.findByText('IT desk, ext. 200')).toBeInTheDocument();
        expect(screen.queryByTestId('help-contact-input')).toBeNull();
        expect(screen.queryByTestId('help-open-learning')).toBeNull();
    });

    it('says who to ask when no contact is set, and opens the Learning Center', async () => {
        serve(null);
        const onOpenLearning = vi.fn();
        const user = userEvent.setup();
        render(withQueryClient(<SelfHostedHelpSection showLearningLink onOpenLearning={onOpenLearning} canEditContact={false} />));
        await waitFor(() => expect(screen.getByTestId('help-contact').textContent).toMatch(/Ask your administrator/));
        await user.click(screen.getByTestId('help-open-learning'));
        expect(onOpenLearning).toHaveBeenCalled();
    });

    it('lets an organisation admin set it', async () => {
        const api = serve(null);
        const user = userEvent.setup();
        render(withQueryClient(<SelfHostedHelpSection showLearningLink={false} onOpenLearning={vi.fn()} canEditContact />));
        await user.type(await screen.findByTestId('help-contact-input'), 'Ask Sam, ext. 12');
        await user.click(screen.getByTestId('help-contact-save'));
        await waitFor(() => expect(api.callsTo('PUT', '/ai/help-contact')).toHaveLength(1));
        expect(api.callsTo('PUT', '/ai/help-contact')[0].body).toEqual({ contact: 'Ask Sam, ext. 12' });
        expect(await screen.findByText('Ask Sam, ext. 12', { selector: '[data-testid="help-contact"]' })).toBeInTheDocument();
    });
});
