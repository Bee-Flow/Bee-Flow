import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import FloatingValidationPill from './FloatingValidationPill';
import { omitted } from '@/test/mocks';
import type { ComponentProps } from 'react';

const def = {
    trigger: { id: 'trg', label: 'Manual trigger' },
    steps: [{ id: 'cond_7f748746', type: 'condition', label: 'If' }],
};

describe('FloatingValidationPill — never shows raw step ids', () => {
    beforeEach(() => cleanup());

    it('shows the step LABEL, not the raw id, for a validation record', async () => {
        const user = userEvent.setup();
        render(
            <FloatingValidationPill {...omitted<ComponentProps<typeof FloatingValidationPill>>()}
                def={def}
                validation={{
                    errors: [{ code: 'condition.expr_missing', path: 'steps[cond_7f748746].expr', message: 'Step cond_7f748746: expr is required.', severity: 'error' }],
                    warnings: [],
                }}
            />,
        );
        await user.click(screen.getByTitle(/validation issue/));
        expect(screen.getByText('If:', { exact: false })).toBeTruthy();
        expect(screen.getByText(/expr is required/)).toBeTruthy();
        expect(screen.queryByText(/cond_7f748746/)).toBeNull();
    });

    it('humanizes a raw id embedded in the fatal-error toast text', async () => {
        const user = userEvent.setup();
        render(
            <FloatingValidationPill {...omitted<ComponentProps<typeof FloatingValidationPill>>()}
                def={def}
                fatalError="runPartial: step cond_7f748746 not found in definition"
                validation={null}
            />,
        );
        await user.click(screen.getByTitle(/validation issue|issue/));
        expect(screen.getByText(/runPartial: step "If" not found in definition/)).toBeTruthy();
        expect(screen.queryByText(/cond_7f748746/)).toBeNull();
    });

    it('clicking a record calls onFocusStep with the owning step id', async () => {
        const user = userEvent.setup();
        const onFocusStep = vi.fn();
        render(
            <FloatingValidationPill {...omitted<ComponentProps<typeof FloatingValidationPill>>()}
                def={def}
                onFocusStep={onFocusStep}
                validation={{
                    errors: [{ code: 'condition.expr_missing', path: 'steps[cond_7f748746].expr', message: 'expr is required.', severity: 'error' }],
                    warnings: [],
                }}
            />,
        );
        await user.click(screen.getByTitle(/validation issue/));
        await user.click(screen.getByText(/expr is required/));
        expect(onFocusStep).toHaveBeenCalledWith('cond_7f748746');
    });

    it('renders nothing when there is nothing to surface', () => {
        const { container } = render(<FloatingValidationPill {...omitted<ComponentProps<typeof FloatingValidationPill>>()} validation={null} />);
        expect(container.firstChild).toBeNull();
    });

    it('closes on Escape and returns focus to the disclosure', async () => {
        const user = userEvent.setup();
        render(<FloatingValidationPill def={def} fatalError="Connection lost" validation={null} onDismissFatal={vi.fn()} />);
        const button = screen.getByRole('button', { expanded: false });
        await user.click(button);
        await user.tab();
        await user.keyboard('{Escape}');
        expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(button).toHaveFocus();
    });
});
