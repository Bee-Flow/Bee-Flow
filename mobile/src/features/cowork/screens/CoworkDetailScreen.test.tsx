/**
 * One Cowork schedule. The server hard-deletes a schedule and its runs, and
 * Delete sits right under "Run now" — so the one thing pinned here is that a
 * tap asks first, cancelling keeps it, and only a confirmation deletes. A
 * failed write is said through describeError, not as the raw message.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ApiError, api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { CoworkDetailScreen } from './CoworkDetailScreen';
import { SharedDetailScreen } from './SharedDetailScreen';

jest.setTimeout(60_000);

const mockBack = jest.fn();
jest.mock('expo-router', () => ({
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: mockBack, navigate: jest.fn() }),
    Stack: { Screen: () => null },
}));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const SCHEDULE = {
    id: 'c1',
    title: 'Weekly digest',
    prompt: 'Summarise the week.',
    repeatInterval: 'weekly',
    isActive: true,
    runCount: 3,
};

beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockImplementation((path: string) =>
        Promise.resolve(path === '/api/cowork/c1' ? SCHEDULE : []),
    );
    (api.delete as jest.Mock).mockResolvedValue({ success: true });
});

async function open() {
    await renderScreen(<CoworkDetailScreen id="c1" />);
    await screen.findByText('Summarise the week.');
}

/** The sheet's Delete; the screen's own Delete button carries the same label and renders first. */
async function confirmDelete() {
    const buttons = screen.getAllByLabelText('Delete');
    await fireEvent.press(buttons[buttons.length - 1]!);
}

describe('CoworkDetailScreen', () => {
    it('asks before deleting, and cancelling keeps the schedule', async () => {
        await open();
        await fireEvent.press(screen.getByTestId('cowork-delete'));
        expect(await screen.findByText('Delete this cowork?')).toBeTruthy();
        expect(screen.getByText('“Weekly digest” stops running and its history is removed. This can’t be undone.')).toBeTruthy();
        expect(api.delete).not.toHaveBeenCalled();

        await fireEvent.press(screen.getByText('Cancel'));
        expect(api.delete).not.toHaveBeenCalled();
        expect(mockBack).not.toHaveBeenCalled();
    });

    it('deletes only once confirmed, then goes back', async () => {
        await open();
        await fireEvent.press(screen.getByTestId('cowork-delete'));
        await screen.findByText('Delete this cowork?');
        await confirmDelete();
        await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/cowork/c1'));
        await waitFor(() => expect(mockBack).toHaveBeenCalled());
    });

    it('says a failed delete through describeError, not the raw status', async () => {
        (api.delete as jest.Mock).mockRejectedValueOnce(new ApiError('HTTP 500', { status: 500 }));
        await open();
        await fireEvent.press(screen.getByTestId('cowork-delete'));
        await screen.findByText('Delete this cowork?');
        await confirmDelete();
        expect(await screen.findByText('This is not something you did. Try again in a moment.')).toBeTruthy();
        expect(screen.queryByText('HTTP 500')).toBeNull();
        expect(mockBack).not.toHaveBeenCalled();
    });

    it('saves it as a template only once confirmed', async () => {
        (api.post as jest.Mock).mockResolvedValue({ template: { id: 't1' }, warnings: [] });
        await open();
        await fireEvent.press(screen.getByTestId('cowork-save-template'));
        expect(await screen.findByText(/Colleagues in your organisation can start from it/)).toBeTruthy();
        expect(api.post).not.toHaveBeenCalled();
        const buttons = screen.getAllByLabelText('Save as template');
        await fireEvent.press(buttons[buttons.length - 1]!);
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/save-as-template', {}));
        expect(await screen.findByText('Saved. Colleagues find it under "Start from a template".')).toBeTruthy();
    });

    it('draws its actions in the web’s words', async () => {
        await open();
        expect(screen.getByText('What it does')).toBeTruthy();
        expect(screen.getByText('Pause')).toBeTruthy();
        expect(screen.getByText('Run now')).toBeTruthy();
        expect(screen.getByText('Changing what this asks for is desktop work — open it in the web app.')).toBeTruthy();
    });

    describe('why it is off, and what stops it', () => {
        const serveItem = (over: Record<string, unknown>) =>
            (api.get as jest.Mock).mockImplementation((path: string) =>
                Promise.resolve(path === '/api/cowork/c1' ? { ...SCHEDULE, ...over } : []),
            );

        it('a task waiting for a time says so and offers no Resume', async () => {
            serveItem({ isActive: false, inactiveReason: 'choose_time' });
            await open();
            expect(screen.getByText('Choose when it runs. Until then it waits.')).toBeTruthy();
            expect(screen.getByText('Needs you')).toBeTruthy();
            expect(screen.queryByText('Resume')).toBeNull();
        });

        it('a task its owner paused reads as paused, with Resume', async () => {
            serveItem({ isActive: false, inactiveReason: 'owner' });
            await open();
            expect(screen.getByText('Paused')).toBeTruthy();
            expect(screen.getByText('Resume')).toBeTruthy();
        });

        it('a task an app signed out of reads as failed, not paused', async () => {
            serveItem({ isActive: false, inactiveReason: 'sign_in' });
            await open();
            expect(screen.getByText('Failed')).toBeTruthy();
            expect(screen.queryByText('Paused')).toBeNull();
        });

        it('a running task offers Stop instead of Run now, and says Stopping once pressed', async () => {
            serveItem({ running: true, currentRunStartedAt: '2026-09-02T10:00:00Z' });
            (api.post as jest.Mock).mockResolvedValue({ stopped: true, what: 'run' });
            await open();
            expect(screen.getByText('Running')).toBeTruthy();
            expect(screen.queryByText('Run now')).toBeNull();
            await fireEvent.press(screen.getByTestId('cowork-task-stop'));
            await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/stop'));
            expect(await screen.findByText('Stopping…')).toBeTruthy();
        });
    });

    describe('its fixed steps', () => {
        const step = (id: string, kind: string, title: string, effect: string, app: string | null = null) => ({ id, type: 'integration_action', kind, title, effect, app, depth: 0 });
        const PLAN = {
            automationId: 'a1',
            draft: {
                view: { steps: [step('mail', 'fixed', 'Get the new mail', 'reads', 'outlook'), step('digest', 'deliver', 'Send me the digest', 'sends')], runOrder: ['mail', 'digest'] },
                permissions: { grants: [{ app: 'outlook', effect: 'reads', tools: [] }], sends: 'owner' },
                findings: [],
                fingerprint: 'f'.repeat(64),
                recipients: { digest: 'owner' },
            },
            approved: null,
            upToDate: false,
            stepChanges: [],
            tried: null,
        };
        const serve = (plan: unknown, tryState: unknown = null, item: Record<string, unknown> = { planAutomationId: 'a1' }) =>
            (api.get as jest.Mock).mockImplementation((path: string) => {
                if (path === '/api/cowork/c1') return Promise.resolve({ ...SCHEDULE, ...item });
                if (path === '/api/cowork/c1/plan') return Promise.resolve(plan);
                if (path === '/api/cowork/c1/plan/try/t1') return Promise.resolve(tryState);
                return Promise.resolve([]);
            });

        const SAID = 'Each run reads the new mail and sends you a digest. Slack is not connected, so it is not posted there.';
        const MADE = { id: 'j1', kind: 'make', status: 'done', phase: null, error: null, summary: SAID, stale: false };

        it('says what Bee said about the steps it made while they wait for a yes', async () => {
            serve({ ...PLAN, job: MADE });
            await open();
            expect(await screen.findByText('1. Get the new mail')).toBeTruthy();
            expect(screen.getByTestId('cowork-planner-words')).toHaveTextContent(`What Bee said about these steps: ${SAID}`);
        });

        it('says nothing of a making from other instructions', async () => {
            serve({ ...PLAN, job: { ...MADE, stale: true } });
            await open();
            expect(await screen.findByText('1. Get the new mail')).toBeTruthy();
            expect(screen.queryByTestId('cowork-planner-words')).toBeNull();
        });

        it('lists the steps with their words and what they may do', async () => {
            serve(PLAN);
            await open();
            expect(await screen.findByText('1. Get the new mail')).toBeTruthy();
            expect(screen.getByText('Reads · Outlook')).toBeTruthy();
            expect(screen.getByText('Sends to you')).toBeTruthy();
            expect(screen.getByLabelText('May read: Outlook')).toBeTruthy();
        });

        it('approves exactly the steps on screen, only once confirmed', async () => {
            serve(PLAN);
            (api.post as jest.Mock).mockResolvedValue({ ...PLAN, upToDate: true, activation: 'on' });
            await open();
            await fireEvent.press(await screen.findByTestId('cowork-plan-approve'));
            expect(await screen.findByText('Approve these steps?')).toBeTruthy();
            expect(api.post).not.toHaveBeenCalled();
            const buttons = screen.getAllByLabelText('Approve');
            await fireEvent.press(buttons[buttons.length - 1]!);
            await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/plan/approve', { fingerprint: 'f'.repeat(64) }));
        });

        it('tests them once and follows the test step by step', async () => {
            serve(PLAN, {
                tryId: 't1', status: 'success', done: true, error: null,
                steps: [
                    { id: 'mail', title: 'Get the new mail', kind: 'fixed', effect: 'reads', status: 'success', held: false },
                    { id: 'digest', title: 'Send me the digest', kind: 'deliver', effect: 'sends', status: 'success', held: true, preview: 'Two orders are late.' },
                ],
            });
            (api.post as jest.Mock).mockResolvedValue({ tryId: 't1', fingerprint: 'f'.repeat(64) });
            await open();
            await fireEvent.press(await screen.findByTestId('cowork-plan-test'));
            await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/plan/try'));
            expect(await screen.findByText('Tested just now on your real data. Nothing was changed or sent.')).toBeTruthy();
            expect(screen.getByText('Two orders are late.')).toBeTruthy();
        });

        it('has Bee make steps that are not made yet', async () => {
            serve({ automationId: null, draft: null, approved: null, upToDate: false, stepChanges: [], tried: null }, null, { setup: { steps: 'wanted' } });
            (api.post as jest.Mock).mockResolvedValue({ job: null });
            await open();
            expect(await screen.findByText('The steps are not made yet. Until they are, nothing runs.')).toBeTruthy();
            await fireEvent.press(await screen.findByTestId('cowork-plan-make'));
            await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/plan/make', { background: true }));
        });
    });

    describe('what Cowork proposes', () => {
        const REPAIR = {
            id: 'p1', kind: 'repair', reasonCode: 'reference_unresolved', stepTitle: 'Get mail', status: 'open', fingerprint: 'e'.repeat(64),
            changes: [{ id: 's1', title: 'Get mail', kind: 'fixed', change: 'changed' }], widens: [], replay: null, undoVersion: null,
        };
        const serve = (proposals: unknown[]) =>
            (api.get as jest.Mock).mockImplementation((path: string) => {
                if (path === '/api/cowork/c1') return Promise.resolve(SCHEDULE);
                if (path === '/api/cowork/c1/proposals') return Promise.resolve({ proposals });
                return Promise.resolve([]);
            });

        it('shows a repair and approves exactly the one that was looked at', async () => {
            serve([REPAIR]);
            (api.post as jest.Mock).mockResolvedValue({ proposals: [{ ...REPAIR, status: 'approved' }] });
            await open();
            expect(await screen.findByText("Step 'Get mail' found nothing to work on. A fix is ready.")).toBeTruthy();
            expect(screen.getByText('Nothing it could not do before.')).toBeTruthy();
            await fireEvent.press(screen.getByTestId('cowork-proposal-approve'));
            await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/proposals/p1/approve', { fingerprint: 'e'.repeat(64) }));
            await waitFor(() => expect(screen.queryByTestId('cowork-proposal-p1')).toBeNull());
        });

        it('puts a proposal aside', async () => {
            serve([REPAIR]);
            (api.post as jest.Mock).mockResolvedValue({ proposals: [] });
            await open();
            await fireEvent.press(await screen.findByTestId('cowork-proposal-dismiss'));
            await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/proposals/p1/dismiss', {}));
        });

        it('undoes a step that runs without AI, only once confirmed', async () => {
            serve([{ ...REPAIR, id: 'p2', kind: 'fixed_step', reasonCode: 'steady', status: 'approved', undoVersion: 4 }]);
            (api.post as jest.Mock).mockResolvedValue({});
            await open();
            expect(await screen.findByText("'Get mail' now runs without AI. Faster, and it costs nothing.")).toBeTruthy();
            await fireEvent.press(screen.getByTestId('cowork-proposal-undo'));
            await screen.findByText('Restore brings back the steps as they were approved then. Nothing else of the assignment changes.');
            expect(api.post).not.toHaveBeenCalled();
            const buttons = screen.getAllByLabelText('Undo');
            await fireEvent.press(buttons[buttons.length - 1]!);
            await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/plan/restore', { version: 4 }));
        });
    });

    describe('a run that asked its owner', () => {
        const RUNS = [
            {
                id: 'r1',
                status: 'needs_review',
                startedAt: '2026-09-02T10:00:00Z',
                review: { reason: 'Needs a discount', question: 'May I offer 10%?', summary: null, resolution: null },
            },
            { id: 'r0', status: 'completed', result: 'Sent the digest.', startedAt: '2026-09-01T10:00:00Z', review: null },
        ];
        const noReceipt = () => Promise.reject(new ApiError('HTTP 404', { status: 404 }));
        const serve = (receipt: () => Promise<unknown>) =>
            (api.get as jest.Mock).mockImplementation((path: string) => {
                if (path === '/api/cowork/c1') return Promise.resolve(SCHEDULE);
                if (path === '/api/cowork/c1/runs') return Promise.resolve({ runs: RUNS });
                if (path === '/api/cowork/c1/runs/r0/receipt') return receipt();
                return Promise.resolve([]);
            });

        it('shows the question on top, and sends the answer to that run', async () => {
            serve(noReceipt);
            (api.post as jest.Mock).mockResolvedValue({ ok: true });
            await open();
            expect(await screen.findByText('May I offer 10%?')).toBeTruthy();
            expect(screen.getByText('Needs a discount')).toBeTruthy();
            await fireEvent.changeText(screen.getByTestId('cowork-review-answer'), '  Yes, 10%  ');
            await fireEvent.press(screen.getByTestId('cowork-review-send'));
            await waitFor(() =>
                expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/runs/r1/review', { action: 'answer', answer: 'Yes, 10%' }),
            );
        });

        it('closes it as done by hand without an answer', async () => {
            serve(noReceipt);
            (api.post as jest.Mock).mockResolvedValue({ ok: true });
            await open();
            await screen.findByText('May I offer 10%?');
            await fireEvent.press(screen.getByTestId('cowork-review-done'));
            await waitFor(() =>
                expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/runs/r1/review', { action: 'done_myself' }),
            );
        });

        it('reads a receipt only when a run is opened', async () => {
            serve(() => Promise.resolve({ seq: 7, runId: 'r0', at: null, signed: true }));
            await open();
            await screen.findByText('Sent the digest.');
            expect(api.get).not.toHaveBeenCalledWith('/api/cowork/c1/runs/r0/receipt', expect.anything());
            await fireEvent.press(screen.getByTestId('cowork-run-r0'));
            expect(await screen.findByText('Receipt #7 · signed')).toBeTruthy();
        });

        it('shows no receipt line for a 404', async () => {
            serve(noReceipt);
            await open();
            await screen.findByText('Sent the digest.');
            await fireEvent.press(screen.getByTestId('cowork-run-r0'));
            await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/cowork/c1/runs/r0/receipt', expect.anything()));
            expect(screen.queryByTestId('cowork-receipt')).toBeNull();
        });
    });
});

describe('SharedDetailScreen', () => {
    it('shows what it does and its runs, and nothing to pause, run or delete', async () => {
        (api.get as jest.Mock).mockImplementation((path: string) => {
            if (path === '/api/cowork/shared') {
                return Promise.resolve({ items: [{ id: 's1', ownerId: 'u2', ownerName: 'Ann', title: 'Weekly digest', role: 'viewer' }] });
            }
            if (path === '/api/cowork/shared/s1') {
                return Promise.resolve({
                    role: 'viewer',
                    item: { id: 's1', title: 'Weekly digest', prompt: 'Summarise the week.', isActive: true, nextRunAt: null },
                    runs: [{ id: 'r1', status: 'completed', result: 'Sent it.', startedAt: null, durationMs: 10 }],
                });
            }
            return Promise.resolve([]);
        });
        await renderScreen(<SharedDetailScreen id="s1" />);
        expect(await screen.findByText('Summarise the week.')).toBeTruthy();
        expect(screen.getByText('Sent it.')).toBeTruthy();
        expect(await screen.findByText('Ann’s, you can see it')).toBeTruthy();
        expect(screen.getByText('You can look along here. Changing it is up to Ann.')).toBeTruthy();
        for (const label of ['Pause', 'Resume', 'Run now', 'Delete']) expect(screen.queryByLabelText(label)).toBeNull();
        expect(api.post).not.toHaveBeenCalled();
    });
});
