/**
 * My tasks against canned answers: my open tasks across my team projects
 * (never a colleague's, never a Solution's), My work on top with what is due,
 * the meetings of the week and the approvals waiting, a tick that keeps the
 * task in view, a new task given to me, and a project whose tasks could not
 * be read said by name with a retry.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ApiError, api } from '@/core/api/client';
import { ConfirmProvider } from '@/shared/patterns';
import { renderWithProviders } from '@/shared/testing/renderWithProviders';
import { ToastProvider } from '@/shared/ui';

import { MyTasksScreen } from './MyTasksScreen';

jest.setTimeout(60_000);

const mockPush = jest.fn();
let mockMeetingsOpen = false;

jest.mock('expo-router', () => ({
    useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: () => true, dismissTo: jest.fn() }),
    Stack: { Screen: () => null },
}));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/auth/AuthProvider', () => ({ useCurrentUser: () => ({ id: 'me' }) }));
jest.mock('@/core/access', () => ({ ...jest.requireActual('@/core/access'), useAccess: () => ({}) }));
jest.mock('@/features/studio', () => ({ ...jest.requireActual('@/features/studio'), passesGate: () => mockMeetingsOpen }));

function dayKey(offset: number): string {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const task = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
    id, title, status: 'todo', priority: 'normal', assigneeIds: ['me'], createdBy: 'me', sortOrder: 1, dueDate: null, ...extra,
});

const ANSWERS: Record<string, unknown> = {
    '/api/projects': [
        { id: 'p1', name: 'Sales', kind: 'workspace', permission: 'editor' },
        { id: 'p2', name: 'Ops', kind: 'workspace', permission: 'viewer' },
        { id: 'sol', name: 'Intake kit', kind: 'solution' },
        { id: 'old', name: 'Archive', kind: 'workspace', archivedAt: '2026-01-01T00:00:00Z' },
    ],
    '/api/projects/p1/tasks': {
        role: 'editor',
        tasks: [task('t1', 'Send the offer', { dueDate: dayKey(0) }), task('t2', 'Colleague work', { assigneeIds: ['u2'] })],
    },
    '/api/projects/p2/tasks': { role: 'viewer', tasks: [task('t3', 'Plan the trip')] },
    '/api/projects/p1/members': { ownerId: 'u2', members: [], people: { me: { name: 'Me Myself' }, u2: { name: 'Grace Hopper' } }, groups: {} },
    '/api/automation/approvals': { approvals: [{ id: 'ap1', prompt: 'Approve the invoice', status: 'pending' }] },
    '/api/talk-notes-settings/user/me': { nextcloudConnected: true },
    '/api/transcriptions/talk-meetings': { meetings: [{ title: 'Weekly sync', start: `${dayKey(2)}T10:00:00`, talkToken: 'abc' }] },
    '/api/transcriptions/gmeet-meetings': { connection: { googleConnected: false }, meetings: [] },
};

function answer(path: string) {
    return path.startsWith('/auth/') ? Promise.reject(new Error('403')) : Promise.resolve(ANSWERS[path] ?? null);
}

async function renderScreen() {
    return renderWithProviders(
        <ToastProvider>
            <ConfirmProvider>
                <MyTasksScreen />
            </ConfirmProvider>
        </ToastProvider>,
    );
}

beforeEach(() => {
    jest.clearAllMocks();
    mockMeetingsOpen = false;
    (api.get as jest.Mock).mockImplementation(answer);
});

describe('MyTasksScreen', () => {
    it('lists my open tasks across my team projects, with what is due and what waits for me on top', async () => {
        await renderScreen();
        // Each project's tasks and the approvals are answers of their own: wait for every one.
        expect(await screen.findByText('Plan the trip')).toBeTruthy();
        await waitFor(() => expect(screen.getAllByText('Send the offer').length).toBe(2));
        expect(await screen.findByText('Tasks due this week · 1')).toBeTruthy();
        expect(await screen.findByText('Waiting for your decision · 1')).toBeTruthy();
        expect(screen.queryByText('Colleague work')).toBeNull();
        expect(api.get).not.toHaveBeenCalledWith('/api/projects/sol/tasks', expect.anything());
        expect(api.get).not.toHaveBeenCalledWith('/api/projects/old/tasks', expect.anything());
        expect(api.get).not.toHaveBeenCalledWith('/api/transcriptions/talk-meetings', expect.anything());

        await fireEvent.press(screen.getByTestId('my-work-approvals-ap1'));
        expect(mockPush).toHaveBeenCalledWith('/approvals/ap1');
    });

    it('shows the meetings of the next week for someone with Meeting Notes', async () => {
        mockMeetingsOpen = true;
        await renderScreen();
        expect(await screen.findByText('Weekly sync')).toBeTruthy();
        expect(await screen.findByText('Meetings in the next 7 days · 1')).toBeTruthy();
    });

    it('ticks a task done and keeps it in view; a viewer’s task has no tick', async () => {
        const done = task('t1', 'Send the offer', { status: 'done', dueDate: dayKey(0) });
        (api.patch as jest.Mock).mockImplementation(() => {
            (api.get as jest.Mock).mockImplementation((path: string) =>
                path === '/api/projects/p1/tasks' ? Promise.resolve({ role: 'editor', tasks: [done] }) : answer(path),
            );
            return Promise.resolve({ task: done });
        });
        await renderScreen();
        await screen.findByText('Plan the trip');
        const ticks = screen.getAllByLabelText('Mark as done');
        expect(ticks.filter((tick) => tick.props.accessibilityState?.disabled).length).toBe(1);
        await fireEvent.press(ticks.find((tick) => !tick.props.accessibilityState?.disabled)!);
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/projects/p1/tasks/t1', { status: 'done' }));
        expect(await screen.findByLabelText('Mark as not done')).toBeTruthy();
    });

    it('makes a new task in the one project I may write to, given to me', async () => {
        (api.post as jest.Mock).mockResolvedValue({ task: task('t9', 'Call back') });
        await renderScreen();
        await screen.findByText('Plan the trip');
        await fireEvent.press(screen.getByTestId('my-tasks-new'));
        await fireEvent.changeText(await screen.findByTestId('task-title'), 'Call back');
        await fireEvent.press(screen.getByText('Create task'));
        await waitFor(() =>
            expect(api.post).toHaveBeenCalledWith('/api/projects/p1/tasks', { title: 'Call back', status: 'todo', priority: 'normal', dueDate: null, assigneeIds: ['me'] }),
        );
    });

    it('says which project’s tasks could not be read, and reads them again', async () => {
        (api.get as jest.Mock).mockImplementation((path: string) =>
            path === '/api/projects/p2/tasks' ? Promise.reject(new ApiError('HTTP 500', { status: 500 })) : answer(path),
        );
        await renderScreen();
        expect(await screen.findByText('The tasks of Ops could not be loaded.', {}, { timeout: 10_000 })).toBeTruthy();
        (api.get as jest.Mock).mockImplementation(answer);
        await fireEvent.press(screen.getByText('Try again'));
        expect(await screen.findByText('Plan the trip')).toBeTruthy();
    });
});
