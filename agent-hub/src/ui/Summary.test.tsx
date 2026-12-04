import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Summary } from './Summary';

describe('ui/Summary', () => {
    it('hides the browser triangle and draws the app chevron, which turns while the fold is open', () => {
        render(<details><Summary>Apps and model</Summary><p>inside</p></details>);
        const summary = screen.getByText('Apps and model').closest('summary') as HTMLElement;
        expect(summary.className).toContain('list-none');
        expect(summary.className).toContain('[&::-webkit-details-marker]:hidden');
        expect(summary.querySelector('svg')?.getAttribute('class')).toContain('[[open]>summary>&]:rotate-90');
    });
});
