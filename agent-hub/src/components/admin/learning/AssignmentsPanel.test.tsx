import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import AssignmentsPanel from './AssignmentsPanel';
import type { AssignmentsRead } from './learningTeamApi';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const READ: AssignmentsRead = {
    assignments: [{
        id: 'as1', targetType: 'path', targetId: 'everyday', targetTitle: 'Everyday work', audienceType: 'group', groupId: 'g1', groupName: 'Sales',
        dueDate: '2027-01-31', remind: false, createdAt: '2026-12-01T00:00:00.000Z', courseIds: ['course-foundations'], assignees: 4,
        counts: { not_started: 1, in_progress: 0, done: 2, overdue: 1, unavailable: 0 },
    }],
    courses: [{ id: 'course-foundations', title: 'Bee Flow Foundations', own: false }, { id: 'orgc-1', title: 'Our AI policy', own: true }],
    paths: [{ id: 'everyday', title: 'Everyday work', titleKey: 'learn.path.everyday', courseIds: ['course-foundations'] }],
    groups: [{ id: 'g1', name: 'Sales' }],
};

describe('AssignmentsPanel', () => {
    it('lists the assignments with their audience, due date and progress', async () => {
        stubRecordingFetch(() => jsonResponse(READ));
        renderWithClient(<AssignmentsPanel />);
        const row = await screen.findByTestId('assignment-as1');
        expect(within(row).getByText('Everyday work')).toBeTruthy();
        expect(within(row).getByText('Sales')).toBeTruthy();
        expect(within(row).getByText('Due 2027-01-31')).toBeTruthy();
        expect(within(row).getByText('No reminders')).toBeTruthy();
        expect(within(row).getByTestId('assignment-progress-as1').textContent).toBe('2 of 4 done');
        expect(within(row).getByTestId('assignment-overdue-as1').textContent).toBe('1 overdue');
    });

    it('assigns a course to a group with a due date and sends exactly that', async () => {
        const calls = stubRecordingFetch((call) => (call.method === 'POST' ? jsonResponse({ assignment: { id: 'as2' } }, 201) : jsonResponse(READ)));
        const user = userEvent.setup();
        renderWithClient(<AssignmentsPanel />);
        await screen.findByTestId('assignment-as1');
        const submit = screen.getByTestId('assign-submit') as HTMLButtonElement;
        expect(submit.disabled).toBe(true);
        await user.selectOptions(screen.getByTestId('assign-target'), 'course:orgc-1');
        await user.selectOptions(screen.getByTestId('assign-audience'), 'g1');
        await user.type(screen.getByTestId('assign-due'), '2027-02-01');
        await user.click(submit);
        await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
        const post = calls.find((c) => c.method === 'POST');
        expect(post?.url).toMatch(/\/ai\/learning\/assignments$/);
        expect(post?.body).toEqual({ targetType: 'course', targetId: 'orgc-1', audienceType: 'group', groupId: 'g1', dueDate: '2027-02-01', remind: true });
    });

    it('removes an assignment by its id', async () => {
        const calls = stubRecordingFetch((call) => (call.method === 'POST' ? jsonResponse({ removed: true }) : jsonResponse(READ)));
        const user = userEvent.setup();
        renderWithClient(<AssignmentsPanel />);
        await user.click(await screen.findByTestId('assignment-remove-as1'));
        await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ id: 'as1' }));
        expect(calls.find((c) => c.method === 'POST')?.url).toMatch(/\/ai\/learning\/assignments\/remove$/);
    });

    it('says so when the save is refused', async () => {
        stubRecordingFetch((call) => (call.method === 'POST' ? jsonResponse({ error: 'That course does not exist in this organisation.' }, 400) : jsonResponse(READ)));
        const user = userEvent.setup();
        renderWithClient(<AssignmentsPanel />);
        await screen.findByTestId('assignment-as1');
        await user.selectOptions(screen.getByTestId('assign-target'), 'path:everyday');
        await user.click(screen.getByTestId('assign-submit'));
        expect((await screen.findByRole('alert')).textContent).toBe('Could not save the assignment.');
    });
});
