import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OptionCard, SAVE_BUTTON } from './SettingsList';

describe('OptionCard', () => {
    it('is a radio whose selected state is the ink border and dot of ui/Card, not a status colour', () => {
        render(
            <div role="radiogroup" aria-label="Provider">
                <OptionCard selected onClick={() => {}} title="Local" description="In process" />
                <OptionCard selected={false} onClick={() => {}} title="Remote" />
            </div>,
        );
        const on = screen.getByRole('radio', { name: /Local/ });
        const off = screen.getByRole('radio', { name: /Remote/ });
        expect(on).toHaveAttribute('aria-checked', 'true');
        expect(off).toHaveAttribute('aria-checked', 'false');
        expect(on.className).toContain('border-[var(--ui-text)]');
        expect(off.className).toContain('border-[var(--ui-border)]');
        expect(on.className).not.toMatch(/shadow/);
        expect(on.innerHTML).toContain('bg-[var(--ui-text)]');
        expect(on.innerHTML).not.toMatch(/--success|bg-white/);
        expect(screen.getByText('In process').className).toContain('text-[length:var(--ui-text-sm)]');
        expect(screen.getByText('In process').className).toContain('text-[var(--ui-text-muted)]');
    });

    it('calls onClick when chosen', async () => {
        const onClick = vi.fn();
        render(<OptionCard selected={false} onClick={onClick} title="Remote" />);
        await userEvent.click(screen.getByRole('radio', { name: /Remote/ }));
        expect(onClick).toHaveBeenCalledTimes(1);
    });
});

describe('SAVE_BUTTON', () => {
    it('is the kit primary, the dark fill, at the control height', () => {
        expect(SAVE_BUTTON).toContain('bg-[var(--ui-primary)] text-[var(--ui-on-primary)]');
        expect(SAVE_BUTTON).toContain('min-h-[var(--ui-height-control)]');
    });
});
