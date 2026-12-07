/**
 * The ask_user card (./AskFormCard.tsx) and the filled-in form in the person's message (./FormAnswersBubble.tsx).
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import AskFormCard from './AskFormCard';
import FormAnswersBubble from './FormAnswersBubble';
import type { AskForm } from './askForm';

const FORM: AskForm = {
    id: 'f_1',
    title: 'Your booking',
    submitLabel: 'Book it',
    fields: [
        { id: 'room', type: 'choice', label: 'Which room?', options: ['Small', 'Large'] },
        { id: 'nights', type: 'number', label: 'Nights', min: 1, unit: 'nights', default: 2 },
        { id: 'arrive', type: 'date', label: 'Arriving on' },
        { id: 'breakfast', type: 'yes_no', label: 'Breakfast?', yesLabel: 'Yes, with breakfast', noLabel: 'No breakfast' },
        { id: 'wish', type: 'text', label: 'A wish', required: false },
    ],
};

describe('the ask_user card', () => {
    it('shows each field with its own control and the AI\'s guess filled in', () => {
        render(<AskFormCard form={FORM} state={{ kind: 'pending' }} onAnswer={vi.fn()} />);
        expect(screen.getByRole('heading', { name: 'Your booking' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Small' })).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByLabelText('Nights')).toHaveValue('2');
        expect(screen.getByText('nights')).toBeInTheDocument();
        expect(screen.getByLabelText('Arriving on')).toHaveAttribute('type', 'date');
        expect(screen.getByRole('radio', { name: 'Yes, with breakfast' })).toBeInTheDocument();
        expect(screen.getByText('(optional)')).toBeInTheDocument();
        expect(screen.getByText('Or just type your answer in the chat')).toBeInTheDocument();
    });

    it('says what is missing instead of sending, then sends the reply once it is complete', async () => {
        const user = userEvent.setup();
        const onAnswer = vi.fn();
        render(<AskFormCard form={FORM} state={{ kind: 'pending' }} onAnswer={onAnswer} />);
        await user.click(screen.getByRole('button', { name: 'Book it' }));
        expect(onAnswer).not.toHaveBeenCalled();
        expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['Pick an answer.', 'Pick a date.', 'Pick an answer.']);

        await user.click(screen.getByRole('radio', { name: 'Large' }));
        await user.type(screen.getByLabelText('Arriving on'), '2027-01-15');
        await user.click(screen.getByRole('radio', { name: 'No breakfast' }));
        await user.click(screen.getByRole('button', { name: 'Book it' }));
        expect(onAnswer).toHaveBeenCalledTimes(1);
        const reply = onAnswer.mock.calls[0][0];
        expect(reply.text).toContain('- Which room?: Large');
        expect(reply.text).toContain('- Breakfast?: No breakfast');
        expect(reply.formAnswers.answers.map((a: { display: string }) => a.display)).toEqual(['Large', '2 nights', expect.stringMatching(/^Friday,? 15 January 2027$/), 'No breakfast', '']);
    });

    it('one optional question sent empty goes out as "not answered" instead of hanging on a busy button', async () => {
        const onAnswer = vi.fn();
        const extra: AskForm = { id: 'f_o', fields: [{ id: 'more', type: 'text', label: 'Anything to add?', required: false }] };
        render(<AskFormCard form={extra} state={{ kind: 'pending' }} onAnswer={onAnswer} />);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Send' }));
        expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ text: 'Anything to add?: (not answered)' }));
    });

    it('one quick question sends at the click of its button', async () => {
        const onAnswer = vi.fn();
        const quick: AskForm = { id: 'f_q', fields: [{ id: 'go', type: 'choice', label: 'Which one?', options: ['The first', 'The second'] }] };
        render(<AskFormCard form={quick} state={{ kind: 'pending' }} onAnswer={onAnswer} />);
        expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
        await userEvent.setup().click(screen.getByRole('radio', { name: 'The second' }));
        expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ text: 'The second' }));
    });

    it('suggestions fill the box with one click, and the box still takes anything else', async () => {
        const user = userEvent.setup();
        const onAnswer = vi.fn();
        const form: AskForm = { id: 'f_s', title: 'Room', fields: [
            { id: 'from', type: 'time', label: 'From', options: ['18:00', '19:00'] },
            { id: 'people', type: 'number', label: 'People', unit: 'people', options: ['4', '6'] },
            { id: 'room', type: 'choice', label: 'Which room?', options: ['Small', 'Large'], allowOther: true },
        ] };
        render(<AskFormCard form={form} state={{ kind: 'pending' }} onAnswer={onAnswer} />);
        expect(screen.getByLabelText('From')).toHaveAttribute('type', 'time');
        await user.click(screen.getByRole('radio', { name: '19:00' }));
        expect(screen.getByLabelText('From')).toHaveValue('19:00');
        await user.click(screen.getByRole('radio', { name: '6 people' }));
        await user.clear(screen.getByLabelText('People'));
        await user.type(screen.getByLabelText('People'), '7');
        expect(screen.getByRole('radio', { name: '6 people' })).toHaveAttribute('aria-checked', 'false');
        await user.type(screen.getByLabelText('Which room?: something else'), 'The attic');
        await user.click(screen.getByRole('button', { name: 'Send' }));
        expect(onAnswer.mock.calls[0][0].formAnswers.answers.map((a: { display: string }) => a.display)).toEqual(['19:00', '7 people', 'The attic']);
    });

    it('a follow-up with one question and suggestions sends at the click of one', async () => {
        const onAnswer = vi.fn();
        const form: AskForm = { id: 'f_u', fields: [{ id: 'until', type: 'time', label: 'Until when?', options: ['21:00', '22:00'] }] };
        render(<AskFormCard form={form} state={{ kind: 'pending' }} onAnswer={onAnswer} />);
        expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
        await userEvent.setup().click(screen.getByRole('radio', { name: '22:00' }));
        expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ text: '22:00' }));
    });

    it('waits while a turn runs, and only shows where nothing can be sent', async () => {
        const onAnswer = vi.fn();
        const { rerender } = render(<AskFormCard form={FORM} state={{ kind: 'pending' }} onAnswer={onAnswer} busy />);
        expect(screen.getByRole('button', { name: 'Book it' })).toBeDisabled();
        rerender(<AskFormCard form={FORM} state={{ kind: 'pending' }} onAnswer={null} />);
        expect(screen.queryByRole('button', { name: 'Book it' })).toBeNull();
        expect(screen.queryByText('Or just type your answer in the chat')).toBeNull();
    });

    it('folds to one line once answered or passed by', () => {
        const { rerender } = render(<AskFormCard form={FORM} state={{ kind: 'answered', answers: { formId: 'f_1', answers: [] } }} />);
        expect(screen.getByTestId('ask-form-folded')).toHaveTextContent('Your booking: filled in');
        expect(screen.queryByTestId('ask-form')).toBeNull();
        rerender(<AskFormCard form={FORM} state={{ kind: 'skipped' }} />);
        expect(screen.getByTestId('ask-form-folded')).toHaveTextContent('Your booking: answered in the chat instead');
    });
});

describe('the filled-in form in the person\'s message', () => {
    it('shows every question with the value that was chosen', () => {
        render(<FormAnswersBubble answers={{ formId: 'f_1', title: 'Your booking', answers: [
            { id: 'room', label: 'Which room?', type: 'choice', display: 'Large' },
            { id: 'wish', label: 'A wish', type: 'text', display: '', skipped: true },
        ] }} />);
        expect(screen.getByText('Your booking')).toBeInTheDocument();
        expect(screen.getByText('Which room?').nextSibling).toHaveTextContent('Large');
        expect(screen.getByText('A wish').nextSibling).toHaveTextContent('not filled in');
    });

    it('a quick reply shows its question above the answer', () => {
        render(<FormAnswersBubble answers={{ formId: 'f_q', answers: [{ id: 'go', label: 'Which one?', type: 'choice', display: 'The second' }] }} />);
        expect(screen.getByText('Which one?')).toBeInTheDocument();
        expect(screen.getByText('The second')).toBeInTheDocument();
    });
});
