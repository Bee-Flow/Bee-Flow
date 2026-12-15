import { StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AiDraftPanel, { isBlankForm } from './AiDraftPanel';

/**
 * "Build it with AI": a blank form takes a brief and is drafted whole; a
 * form with questions takes a request and sends the current questions along;
 * the draft lands in the editor through onApply and NOTHING is posted to the
 * automation; Undo restores what the editor held; every server refusal has its
 * own sentence; a parked brief runs once by itself.
 */

const { api } = vi.hoisted(() => ({ api: { draftForm: vi.fn() } }));
vi.mock('@/hooks/useAutomationApi', () => ({ default: () => api }));

const BLANK = { title: 'Get in touch', fields: [{ name: 'name' }, { name: 'email' }, { name: 'message' }] };
const FILLED = { title: 'Feedback', collect: true, fields: [{ name: 'email', type: 'email', label: 'Your e-mail' }] };
const DRAFT = { form: { title: 'Vacation request', fields: [{ name: 'your_name', type: 'text', label: 'Your name' }, { name: 'first_day', type: 'date', label: 'First day' }] }, notes: null };

beforeEach(() => { cleanup(); vi.clearAllMocks(); api.draftForm.mockResolvedValue({ draft: DRAFT, mode: 'create' }); });

describe('isBlankForm', () => {
    it('no questions, or the product\'s own three placeholders, is blank; anything else is not', () => {
        expect(isBlankForm({ fields: [] })).toBe(true);
        expect(isBlankForm(BLANK)).toBe(true);
        expect(isBlankForm({ ...BLANK, title: 'Feedback' })).toBe(false);
        expect(isBlankForm(FILLED)).toBe(false);
    });
});

describe('<AiDraftPanel>', () => {
    it('a blank form: a brief in, the whole form applied, the current form sent for its theme and collect', async () => {
        const user = userEvent.setup();
        const onApply = vi.fn();
        const { rerender } = render(<AiDraftPanel form={BLANK} onApply={onApply} />);
        expect(screen.queryByRole('radiogroup')).toBeNull();
        expect(screen.getByTestId('form-ai-run')).toBeDisabled();
        await user.clear(screen.getByTestId('form-ai-text'));
        await user.type(screen.getByTestId('form-ai-text'), 'A vacation request form');
        await user.click(screen.getByTestId('form-ai-run'));
        await waitFor(() => expect(onApply).toHaveBeenCalledWith(DRAFT.form));
        expect(api.draftForm).toHaveBeenCalledWith({ mode: 'create', brief: 'A vacation request form', current: BLANK });
        rerender(<AiDraftPanel form={DRAFT.form} onApply={onApply} />);
        expect((await screen.findByTestId('form-ai-done')).textContent).toContain('2 questions drafted');
        expect(screen.getByRole('button', { name: /Change the questions/ })).toBeTruthy();
    });

    it('a form with questions: a request in, the current questions along, in revise mode by default', async () => {
        const user = userEvent.setup();
        const onApply = vi.fn();
        render(<AiDraftPanel form={FILLED} onApply={onApply} />);
        const toggle = screen.getByRole('button', { name: 'Build it with AI' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getByTestId('form-ai-text')).not.toBeVisible();
        await user.click(toggle);
        expect(screen.getByTestId('form-ai-text')).toBeVisible();
        expect(screen.getByRole('radio', { name: 'Change the current questions' }).getAttribute('aria-checked')).toBe('true');
        await user.clear(screen.getByTestId('form-ai-text'));
        await user.type(screen.getByTestId('form-ai-text'), 'add a phone number');
        await user.click(screen.getByTestId('form-ai-run'));
        await waitFor(() => expect(onApply).toHaveBeenCalled());
        expect(api.draftForm).toHaveBeenCalledWith({ mode: 'revise', note: 'add a phone number', current: FILLED });
    });

    it('"Start over" on a filled form sends a brief instead', async () => {
        const user = userEvent.setup();
        render(<AiDraftPanel form={FILLED} onApply={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Build it with AI' }));
        await user.click(screen.getByRole('radio', { name: 'Start over from a description' }));
        await user.clear(screen.getByTestId('form-ai-text'));
        await user.type(screen.getByTestId('form-ai-text'), 'something new');
        await user.click(screen.getByTestId('form-ai-run'));
        await waitFor(() => expect(api.draftForm).toHaveBeenCalledWith({ mode: 'create', brief: 'something new', current: FILLED }));
    });

    it('Undo puts back exactly what the editor held before the draft', async () => {
        const user = userEvent.setup();
        const onApply = vi.fn();
        const { rerender } = render(<AiDraftPanel form={FILLED} onApply={onApply} />);
        await user.click(screen.getByRole('button', { name: 'Build it with AI' }));
        await user.clear(screen.getByTestId('form-ai-text'));
        await user.type(screen.getByTestId('form-ai-text'), 'shorter');
        await user.click(screen.getByTestId('form-ai-run'));
        await waitFor(() => expect(onApply).toHaveBeenCalledWith(DRAFT.form));
        rerender(<AiDraftPanel form={DRAFT.form} onApply={onApply} />);
        await screen.findByTestId('form-ai-done');
        await user.click(screen.getByTestId('form-ai-undo'));
        expect(onApply).toHaveBeenLastCalledWith(FILLED);
        expect(onApply.mock.calls[1][0]).not.toBe(FILLED); // a copy, not the same object
        expect(screen.queryByTestId('form-ai-undo')).toBeNull();
    });

    it('every refusal has its own sentence, and the box keeps its text to try again', async () => {
        const user = userEvent.setup();
        render(<AiDraftPanel form={BLANK} onApply={vi.fn()} />);
        const cases: [{ code?: string; status?: number; message?: string }, RegExp][] = [
            [{ code: 'no_model', status: 503 }, /No AI model is set up/],
            [{ code: 'ai_unusable', status: 502 }, /did not return a usable form/],
            [{ status: 429 }, /Too many drafts/],
            [{ message: 'boom' }, /boom/],
        ];
        for (const [err, re] of cases) {
            api.draftForm.mockRejectedValueOnce(Object.assign(new Error(err.message || 'x'), err));
            await user.clear(screen.getByTestId('form-ai-text'));
            await user.type(screen.getByTestId('form-ai-text'), 'a brief');
            await user.click(screen.getByTestId('form-ai-run'));
            expect((await screen.findByRole('alert')).textContent).toMatch(re);
            expect((screen.getByTestId('form-ai-text') as HTMLInputElement).value).toBe('a brief');
        }
    });

    it('keeps a manual change made while the model is drafting and lets the author retry', async () => {
        const user = userEvent.setup();
        const onApply = vi.fn();
        let finish!: () => void;
        api.draftForm.mockImplementationOnce(() => new Promise(resolve => {
            finish = () => resolve({ draft: DRAFT });
        }));
        const { rerender } = render(<AiDraftPanel form={BLANK} onApply={onApply} />);
        await user.type(screen.getByTestId('form-ai-text'), 'Holiday form');
        await user.click(screen.getByTestId('form-ai-run'));
        const latest = { ...FILLED, title: 'Manual correction' };
        rerender(<AiDraftPanel form={latest} onApply={onApply} />);
        await act(async () => { finish(); });
        expect(onApply).not.toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toMatch(/changed/i);
        expect(screen.getByTestId('form-ai-text')).toHaveValue('Holiday form');
        await user.click(screen.getByTestId('form-ai-run'));
        expect(api.draftForm).toHaveBeenLastCalledWith(expect.objectContaining({ current: latest }));
        expect(onApply).toHaveBeenCalledTimes(1);
    });

    it('never offers a stale undo after new manual changes', async () => {
        const onApply = vi.fn();
        const { rerender } = render(<AiDraftPanel form={BLANK} onApply={onApply} seed="A holiday form" />);
        await waitFor(() => expect(onApply).toHaveBeenCalled());
        rerender(<AiDraftPanel form={DRAFT.form} onApply={onApply} />);
        expect(screen.getByTestId('form-ai-undo')).toBeEnabled();
        rerender(<AiDraftPanel form={{ ...DRAFT.form, title: 'Manual revision' }} onApply={onApply} />);
        expect(screen.queryByTestId('form-ai-undo')).toBeNull();
        expect(screen.queryByTestId('form-ai-done')).toBeNull();
    });

    it('applies a parked request once under Strict Mode', async () => {
        const onApply = vi.fn();
        render(<StrictMode><AiDraftPanel form={BLANK} onApply={onApply} seed="A holiday form" /></StrictMode>);
        await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
        expect(api.draftForm).toHaveBeenCalledTimes(1);
    });

    it('a parked brief runs once by itself', async () => {
        const onApply = vi.fn();
        const { rerender } = render(<AiDraftPanel form={BLANK} onApply={onApply} seed="A vacation request form" />);
        await waitFor(() => expect(api.draftForm).toHaveBeenCalledWith({ mode: 'create', brief: 'A vacation request form', current: BLANK }));
        await waitFor(() => expect(onApply).toHaveBeenCalled());
        rerender(<AiDraftPanel form={DRAFT.form} onApply={onApply} seed="A vacation request form" />);
        expect(api.draftForm).toHaveBeenCalledTimes(1);
    });
});
