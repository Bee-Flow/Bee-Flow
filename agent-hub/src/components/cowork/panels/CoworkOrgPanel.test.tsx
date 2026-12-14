// Admin rules, the page of Cowork for administrators: the budget meter has three states (fine, from 80% close, from
// 100% over) with their sentence, switches save at once, "Proof of each run" says what the audit found, and someone
// who is no administrator sees only that. The network is the seam (a recording fetch); no module is mocked.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import CoworkOrgPanel, { budgetState } from './CoworkOrgPanel';
import type { ReceiptsAudit } from '@/api/coworkOrgPanel';

afterEach(() => { vi.unstubAllGlobals(); });

const POLICY = { ceiling: 'asks_before_sending', readOnly: false, unattendedApps: null, monthlyBudget: 500, habitsAllowed: true, autoFix: true };
const AUDIT: ReceiptsAudit = { checkedAt: '2026-11-24T10:00:00Z', items: 12, receipts: 1204, unsigned: 0, missing: 0, problems: [], truncated: false, ok: true };

function serve({ spent = 100, policy = POLICY, audit = AUDIT, admin = true } = {}) {
    return stubRecordingFetch(({ method, url }) => {
        if (url.endsWith('/api/cowork/policy/mine/org')) return admin ? jsonResponse({ orgId: 'org1', name: 'Northwind', spent }) : jsonResponse({ error: 'Only organization admins can see this.' }, 403);
        if (url.endsWith('/api/cowork/policy/mine/receipts-audit')) return jsonResponse(audit);
        if (url.endsWith('/api/cowork/policy/org1')) return jsonResponse(method === 'PUT' ? { ...policy, readOnly: true } : policy);
        return jsonResponse({});
    });
}
const put = (calls: RecordedCall[]) => calls.find((c) => c.method === 'PUT' && c.url.endsWith('/api/cowork/policy/org1'));

describe('budgetState', () => {
    it.each([[0, 'fine'], [399, 'fine'], [400, 'close'], [499, 'close'], [500, 'over'], [900, 'over']])('%i of 500 euros is %s', (spent, level) => {
        expect(budgetState(spent, 500).level).toBe(level);
    });
});

describe('CoworkOrgPanel', () => {
    it.each([
        [100, 'fine', '€100 of €500 used this month (20%).', 'Nobody sees a notice until 80% is used.'],
        [450, 'close', '€450 of €500 used this month (90%).', 'Everyone sees a notice on their home page from 80%.'],
        [520, 'over', '€520 of €500 used this month (104%).', 'The limit is reached. New runs are refused'],
    ])('the budget meter at %i euros is %s, with its sentence', async (spent, level, used, sentence) => {
        serve({ spent });
        renderWithClient(<CoworkOrgPanel />);
        const meter = await screen.findByTestId('cowork-org-budget');
        expect(meter).toHaveAttribute('data-level', level);
        expect(within(meter).getByRole('progressbar', { name: 'Used of the limit this month' })).toHaveAttribute('value', String(Math.min(100, Math.round((spent / 500) * 100))));
        expect(meter).toHaveTextContent(used);
        expect(meter).toHaveTextContent(sentence);
    });

    it('saves a new budget on its own button, and an empty box means no limit', async () => {
        const calls = serve();
        renderWithClient(<CoworkOrgPanel />);
        const user = userEvent.setup();
        const box = await screen.findByLabelText('For all assignments together, in euros a month');
        expect(box).toHaveValue('500');
        await user.clear(box);
        await user.type(box, '750');
        await user.click(screen.getByRole('button', { name: 'Save limit' }));
        await waitFor(() => expect(put(calls)?.body).toEqual({ monthlyBudget: 750 }));
        await user.clear(box);
        await user.type(box, '0');
        expect(screen.getByRole('alert')).toHaveTextContent('Fill in an amount above 0');
        expect(screen.getByRole('button', { name: 'Save limit' })).toBeDisabled();
    });

    it('offers the same orb default in Admin rules without changing any permissions', async () => {
        const calls = serve();
        renderWithClient(<CoworkOrgPanel />);
        const field = await screen.findByRole('combobox', { name: 'Default appearance of Bee’s orb' });
        await userEvent.setup().selectOptions(field, 'compact');
        await waitFor(() => expect(put(calls)?.body).toEqual({ orbDefault: 'compact' }));
    });

    it('a switch saves at once', async () => {
        const calls = serve();
        renderWithClient(<CoworkOrgPanel />);
        const readOnly = await screen.findByRole('switch', { name: 'Read-only mode' });
        await waitFor(() => expect(readOnly).toBeEnabled());
        await userEvent.setup().click(readOnly);
        await waitFor(() => expect(put(calls)?.body).toEqual({ readOnly: true }));
        expect(screen.getByRole('switch', { name: 'Allow “Suggest an assignment when I repeat a question”' })).toBeChecked();
    });

    it('checks every receipt on "Check now" and offers the file', async () => {
        serve();
        renderWithClient(<CoworkOrgPanel />);
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Check now' }));
        expect(await screen.findByText('All 1,204 receipts of 12 assignments check out, checked just now.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Export the audit file' })).toHaveAttribute('href', expect.stringContaining('/api/cowork/policy/mine/receipts-audit?download=true'));
    });

    it('says plainly when a receipt does not check out', async () => {
        serve({ audit: { ...AUDIT, ok: false, problems: [{ itemId: 'x', seq: 4, kind: 'content' }], missing: 2 } });
        renderWithClient(<CoworkOrgPanel />);
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Check now' }));
        expect(await screen.findByText('1 of 12 assignments have a receipt that does not check out, and 2 runs have no receipt.')).toBeInTheDocument();
    });

    it('is called Admin rules, with the names a user can guess for its sections', async () => {
        serve();
        renderWithClient(<CoworkOrgPanel />);
        expect(await screen.findByRole('heading', { level: 1, name: 'Admin rules' })).toBeInTheDocument();
        await screen.findByRole('switch', { name: 'Read-only mode' });
        expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Monthly spending limit', 'Apps assignments may use without asking', 'For all assignments', 'Proof of each run']);
    });

    it('shows someone who is no administrator nothing but that', async () => {
        serve({ admin: false });
        renderWithClient(<CoworkOrgPanel />);
        expect(await screen.findByText('Only administrators of your organisation can see and change these rules.')).toBeInTheDocument();
        expect(screen.queryByRole('switch')).toBeNull();
    });
    it('lets an administrator retry an unavailable service without claiming access was denied', async () => {
        let available = false;
        stubRecordingFetch(({url}) => {
            if (url.endsWith('/mine/org')) return available ? jsonResponse({orgId: 'org1', name: 'Northwind', spent: 0}) : jsonResponse({}, 503);
            return jsonResponse(POLICY);
        });
        renderWithClient(<CoworkOrgPanel />);
        const retry = await screen.findByRole('button', {name: 'Try again'});
        expect(screen.queryByText(/Only administrators of your organisation/)).toBeNull();
        available = true;
        await userEvent.setup().click(retry);
        expect(await screen.findByRole('switch', {name: 'Read-only mode'})).toBeVisible();
    });

});
