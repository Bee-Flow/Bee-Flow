import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import FormField from './FormField';

describe('FormField', () => {
    it('ties the label to the control and puts the hint on the 13 px step', () => {
        render(<FormField label="Name" htmlFor="ff-name" hint="As shown to members"><input id="ff-name" /></FormField>);
        expect(screen.getByLabelText('Name')).toHaveAttribute('id', 'ff-name');
        expect(screen.getByText('As shown to members').className).toContain('--ui-text-sm');
    });

    it('shows the error instead of the hint, in the danger colour, without an inline style', () => {
        render(<FormField label="Name" hint="As shown" error="Required"><input /></FormField>);
        const error = screen.getByText('Required');
        expect(error.className).toContain('text-[var(--ui-danger)]');
        expect(error.getAttribute('style')).toBeNull();
        expect(screen.queryByText('As shown')).toBeNull();
    });
});
