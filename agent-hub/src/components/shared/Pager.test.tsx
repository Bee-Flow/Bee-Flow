import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import Pager from './Pager';

import { malformed } from '@/test/mocks';
/**
 * The 1d table footer. Pinned: the range sentence with its three numbers,
 * the bounds (Previous dead on the first page, Next dead on the last), the
 * offsets handed back, and that an UNKNOWN total draws nothing — never
 * "Rows 1–12 of 0".
 */

vi.mock('../../hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));

describe('Pager', () => {
    it('first page of 93 by 12: "Rows 1–12 of 93", Previous disabled, Next live', () => {
        render(<Pager offset={0} limit={12} total={93} onOffset={() => {}} testId="p" />);
        expect(screen.getByTestId('p-range').textContent).toBe('Rows 1–12 of 93');
        expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    });

    it('a middle page: both live, offsets step by limit', async () => {
        const user = userEvent.setup();
        const onOffset = vi.fn();
        render(<Pager offset={24} limit={12} total={93} onOffset={onOffset} testId="p" />);
        expect(screen.getByTestId('p-range').textContent).toBe('Rows 25–36 of 93');
        await user.click(screen.getByRole('button', { name: 'Previous' }));
        expect(onOffset).toHaveBeenLastCalledWith(12);
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(onOffset).toHaveBeenLastCalledWith(36);
    });

    it('the last, short page: "Rows 85–93 of 93", Next disabled', async () => {
        const user = userEvent.setup();
        const onOffset = vi.fn();
        render(<Pager offset={84} limit={12} total={93} onOffset={onOffset} testId="p" />);
        expect(screen.getByTestId('p-range').textContent).toBe('Rows 85–93 of 93');
        expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(onOffset).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Previous' }));
        expect(onOffset).toHaveBeenCalledWith(72);
    });

    it('one page in total: the range reads, both buttons dead', () => {
        render(<Pager offset={0} limit={12} total={7} onOffset={() => {}} testId="p" />);
        expect(screen.getByTestId('p-range').textContent).toBe('Rows 1–7 of 7');
        expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    });

    it('Previous from a short first step never goes below 0', async () => {
        const user = userEvent.setup();
        const onOffset = vi.fn();
        render(<Pager offset={5} limit={12} total={93} onOffset={onOffset} testId="p" />);
        await user.click(screen.getByRole('button', { name: 'Previous' }));
        expect(onOffset).toHaveBeenCalledWith(0);
    });

    it('an offset past the end (rows were deleted) is pulled back onto the last row', () => {
        render(<Pager offset={200} limit={12} total={93} onOffset={() => {}} testId="p" />);
        expect(screen.getByTestId('p-range').textContent).toBe('Rows 93–93 of 93');
        expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    });

    it('an unknown or empty total renders nothing at all', () => {
        const { rerender } = render(<Pager offset={0} limit={12} total={null} onOffset={() => {}} testId="p" />);
        expect(screen.queryByTestId('p')).toBeNull();
        rerender(<Pager offset={0} limit={12} onOffset={() => {}} testId="p" />);
        expect(screen.queryByTestId('p')).toBeNull();
        rerender(<Pager offset={0} limit={12} total={0} onOffset={() => {}} testId="p" />);
        expect(screen.queryByTestId('p')).toBeNull();
        rerender(<Pager offset={0} limit={12} total={malformed<number>('x')} onOffset={() => {}} testId="p" />);
        expect(screen.queryByTestId('p')).toBeNull();
    });

    it('is the 11px tertiary footer row with hairline rounded-md buttons; the live one reads in primary ink', () => {
        render(<Pager offset={0} limit={12} total={93} onOffset={() => {}} testId="p" />);
        const row = screen.getByTestId('p');
        expect(row.className).toMatch(/\bflex items-center gap-2 px-4 py-2 text-\[var\(--ui-text-muted\)\]/);
        expect(row.className).toContain('text-[length:var(--ui-text-sm)]');
        const prev = screen.getByTestId('p-prev');
        const next = screen.getByTestId('p-next');
        for (const b of [prev, next]) {
            expect(b.className).toContain('h-[var(--ui-height-control-sm)]');
            expect(b.className).toContain('rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)]');
        }
        expect(next.className).toMatch(/text-\[var\(--ui-text\)\]/);
        expect(prev.className).not.toMatch(/text-\[var\(--ui-text\)\]/);
        expect(prev.parentElement!.className).toMatch(/\bml-auto\b/);
    });
});
