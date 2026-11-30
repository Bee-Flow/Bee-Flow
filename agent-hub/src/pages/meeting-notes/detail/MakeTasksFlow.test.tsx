/**
 * "Make tasks" outside a project: the member chooses where the tasks go,
 * "My tasks" first, then their own projects; choosing one files the meeting
 * there and opens that project's task dialog. A meeting in a project goes
 * straight to its dialog.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';

vi.mock('@/components/projects/workspace/tasks/MeetingTasksDialog', () => ({
    default: ({ projectId, meetingId }: { projectId: string; meetingId: string }) => <div data-testid="tasks-dialog">{`${projectId}/${meetingId}`}</div>,
}));

import MakeTasksFlow from './MakeTasksFlow';

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => ({
    ok: status >= 200 && status < 300, status,
    json: async () => body, text: async () => JSON.stringify(body),
    headers: new Headers({ 'content-type': 'application/json' }),
});

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        const u = String(url);
        const method = init?.method || 'GET';
        if (u.includes('/api/projects?') && method === 'GET') {
            return answer([
                { id: 'p1', name: 'Client launch', permission: 'editor' },
                { id: 'p2', name: 'Read only', permission: 'viewer' },
            ]);
        }
        if (u.endsWith('/api/projects') && method === 'POST') return answer({ id: 'mine', name: 'My tasks', ownerId: 'u1' });
        if (u.endsWith('/resources') && method === 'PUT') return answer({ ok: true });
        return answer({ error: 'unexpected' }, 404);
    });
});

describe('MakeTasksFlow', () => {
    it('a meeting in a project goes straight to that project\'s task dialog', () => {
        renderWithClient(<MakeTasksFlow meeting={{ id: 'm1', projectId: 'p9' }} currentUser={{ id: 'u1' }} onClose={() => {}} />);
        expect(screen.getByTestId('tasks-dialog')).toHaveTextContent('p9/m1');
    });

    it('outside a project it offers My tasks and the projects the member can add to, then files the meeting', async () => {
        const user = userEvent.setup();
        const onFiled = vi.fn();
        renderWithClient(<MakeTasksFlow meeting={{ id: 'm1' }} currentUser={{ id: 'u1' }} onClose={() => {}} onFiled={onFiled} />);
        expect(await screen.findByText('Client launch')).toBeInTheDocument();
        expect(screen.queryByText('Read only')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /Client launch/ }));
        expect(await screen.findByTestId('tasks-dialog')).toHaveTextContent('p1/m1');
        expect(onFiled).toHaveBeenCalledWith('p1');
        const put = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith('/api/projects/p1/resources') && (i as RequestInit)?.method === 'PUT');
        expect(JSON.parse(String((put?.[1] as RequestInit).body))).toEqual({ kind: 'meeting', id: 'm1', attach: true });
    });

    it('My tasks makes the member\'s own project on first use', async () => {
        const user = userEvent.setup();
        renderWithClient(<MakeTasksFlow meeting={{ id: 'm1' }} currentUser={{ id: 'u1' }} onClose={() => {}} />);
        await screen.findByText('Client launch');
        await user.click(screen.getByRole('button', { name: /My tasks/ }));
        await waitFor(() => expect(screen.getByTestId('tasks-dialog')).toHaveTextContent('mine/m1'));
    });
});
