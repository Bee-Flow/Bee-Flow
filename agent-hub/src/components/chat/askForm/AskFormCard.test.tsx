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

    it('one quick question sends at the click of its button', async () => {
        const onAnswer = vi.fn();
        const quick: AskForm = { id: 'f_q', fields: [{ id: 'go', type: 'choice', label: 'Which one?', options: ['The first', 'The second'] }] };
        render(<AskFormCard form={quick} state={{ kind: 'pending' }} onAnswer={onAnswer} />);
        expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
        await userEvent.setup().click(screen.getByRole('radio', { name: 'The second' }));
        expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ text: 'The second' }));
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
