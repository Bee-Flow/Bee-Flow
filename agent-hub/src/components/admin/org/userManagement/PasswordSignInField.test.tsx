import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { tParams } from '@/test/i18n';
import PasswordSignInField from './PasswordSignInField';

describe('PasswordSignInField', () => {
    it('allows password sign-in for a work account instead of typing its password', async () => {
        const onChange = vi.fn();
        render(<PasswordSignInField allowed={false} passwordSet={false} onChange={onChange} t={tParams} />);
        expect(document.querySelector('input[type="password"]')).toBeNull();
        await userEvent.click(screen.getByRole('checkbox', { name: 'Also allow sign-in with a password' }));
        expect(onChange).toHaveBeenCalledWith(true);
    });

    it('says whether the person has set it up', () => {
        const { rerender } = render(<PasswordSignInField allowed passwordSet={false} onChange={() => {}} t={tParams} />);
        expect(screen.getByText('Not set up yet.')).toBeInTheDocument();
        rerender(<PasswordSignInField allowed passwordSet onChange={() => {}} t={tParams} />);
        expect(screen.getByText('Set up by this person.')).toBeInTheDocument();
    });
});
