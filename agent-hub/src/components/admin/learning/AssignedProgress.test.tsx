import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import AssignedProgress, { type AssignedProgressMember } from './AssignedProgress';

afterEach(cleanup);

const item = (over: Partial<NonNullable<AssignedProgressMember['assigned']>[number]>) => ({
    assignmentId: 'as1', courseId: 'course-foundations', status: 'not_started' as const, completedAt: null, score: null,
    lessonsDone: 0, lessonsTotal: 8, dueDate: '2027-01-31', ...over,
});

const MEMBERS: AssignedProgressMember[] = [
    { userId: 'u1', displayName: 'Ann', email: 'ann@example.test', assigned: [item({ status: 'done', completedAt: '2026-12-03T10:00:00Z', score: 80, lessonsDone: 8 })] },
    { userId: 'u2', displayName: 'Ben', email: null, assigned: [item({ status: 'overdue', courseId: 'orgc-1', lessonsTotal: 2 })] },
    { userId: 'u3', displayName: 'Cas', email: null, assigned: [] },
];
const COURSES = [{ id: 'course-foundations', title: 'Bee Flow Foundations' }, { id: 'orgc-1', title: 'Our AI policy' }];

describe('AssignedProgress', () => {
    it('shows each assigned course per person with status, completion date, score and due date, overdue first', () => {
        render(<AssignedProgress members={MEMBERS} courses={COURSES} />);
        const rows = screen.getAllByTestId(/^assigned-row-/);
        expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['assigned-row-u2-orgc-1', 'assigned-row-u1-course-foundations']);
        expect(screen.getByTestId('assigned-status-u2-orgc-1').textContent).toBe('Overdue');
        expect(rows[1].textContent).toContain('80%');
        expect(rows[1].textContent).toContain('2027-01-31');
        expect(rows[0].textContent).toContain('Our AI policy');
    });

    it('filters on a status', async () => {
        const user = userEvent.setup();
        render(<AssignedProgress members={MEMBERS} courses={COURSES} />);
        await user.selectOptions(screen.getByTestId('assigned-progress-filter'), 'done');
        expect(screen.getAllByTestId(/^assigned-row-/).map((r) => r.getAttribute('data-testid'))).toEqual(['assigned-row-u1-course-foundations']);
        await user.selectOptions(screen.getByTestId('assigned-progress-filter'), 'in_progress');
        expect(screen.queryAllByTestId(/^assigned-row-/)).toEqual([]);
        expect(screen.getByText('No one matches this status.')).toBeTruthy();
    });

    it('renders nothing when nothing is assigned', () => {
        const { container } = render(<AssignedProgress members={[{ userId: 'u3', displayName: 'Cas', email: null }]} courses={COURSES} />);
        expect(container.innerHTML).toBe('');
    });
});
