/**
 * "Assigned to you" on the Learning Center's home: only open assignments show, each with how far the learner is and
 * when it is due, and Open goes to the first course of it that is not done.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MyAssignment } from '@/api/queries/learningCenter';
import { AssignedList } from './AssignedList';

function assignment(over: Partial<MyAssignment>): MyAssignment {
    return {
        id: 'a1', targetType: 'course', targetId: 'org-course-x', title: 'Handling client files', dueDate: null,
        assignedAt: '2026-12-01T00:00:00Z', status: 'not_started',
        courses: [{ courseId: 'org-course-x', title: 'Handling client files', status: 'not_started', completedAt: null, lessonsDone: 0, lessonsTotal: 3 }],
        ...over,
    };
}

describe('AssignedList', () => {
    it('renders nothing when nothing open is assigned', () => {
        const { container } = render(<AssignedList assignments={[assignment({ status: 'done', courses: [] })]} onOpenCourse={vi.fn()} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('shows progress and the due date, and opens the first course that is not done', async () => {
        const onOpenCourse = vi.fn();
        render(<AssignedList onOpenCourse={onOpenCourse} assignments={[
            assignment({
                id: 'a2', targetType: 'path', targetId: 'no-such-path', title: 'Onboarding path', status: 'overdue', dueDate: '2026-11-30',
                courses: [
                    { courseId: 'c-done', title: 'First', status: 'done', completedAt: '2026-11-01T00:00:00Z', lessonsDone: 2, lessonsTotal: 2 },
                    { courseId: 'c-next', title: 'Second', status: 'in_progress', completedAt: null, lessonsDone: 1, lessonsTotal: 4 },
                ],
            }),
        ]} />);
        const item = screen.getByTestId('learn-assigned-item');
        expect(item).toHaveAttribute('data-status', 'overdue');
        expect(item).toHaveTextContent('Onboarding path');
        expect(item).toHaveTextContent('3/6 lessons');
        expect(item).toHaveTextContent(/Overdue since/);
        await userEvent.click(screen.getByRole('button', { name: 'Open' }));
        expect(onOpenCourse).toHaveBeenCalledWith('c-next');
    });
});
