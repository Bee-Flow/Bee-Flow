import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import MarkdownRenderer from './MarkdownRenderer';

describe('MarkdownRenderer math', () => {
    it('typesets LaTeX written in brackets, parentheses and \\( \\)', () => {
        const { container } = render(
            <MarkdownRenderer content={'[ A = \\frac{0{,}004}{1-(1{,}004)^{-60}} ]\n\nDus (0{,}15 \\times 80 = 12) en \\(x^{2}\\).'} />,
        );
        expect(container.querySelectorAll('.katex').length).toBe(3);
        expect(container.querySelector('.katex-html')?.textContent).not.toContain('\\frac');
        expect(container.querySelector('.katex-html')?.textContent).not.toContain('\\times');
    });

    it('keeps code and amounts as written', () => {
        const { container } = render(<MarkdownRenderer content={'Prijs € 12.500\n\n`\\(x\\)`'} />);
        expect(container.querySelectorAll('.katex').length).toBe(0);
        expect(container.textContent).toContain('€ 12.500');
        expect(container.textContent).toContain('\\(x\\)');
    });

    it('shows dollar amounts as plain text, not as a formula', () => {
        const cases = [
            '$0,25 … $1,50',
            'it costs $5 or $10',
            'between $1.200 and $1.500 per month',
            'US$ 5 per seat',
        ];
        for (const text of cases) {
            const { container, unmount } = render(<MarkdownRenderer content={text} />);
            expect(container.querySelectorAll('.katex').length).toBe(0);
            expect(container.textContent).toContain(text);
            unmount();
        }
    });

    it('keeps prices in a table and in inline code as text, and still typesets real math next to a price', () => {
        const table = render(<MarkdownRenderer content={'| Plan | Price |\n| --- | --- |\n| Basic | $5 to $10 |'} />);
        expect(table.container.querySelectorAll('.katex').length).toBe(0);
        expect(table.container.querySelector('td:last-child')?.textContent).toBe('$5 to $10');
        table.unmount();

        const code = render(<MarkdownRenderer content={'Run `price=$5; max=$10` first'} />);
        expect(code.container.querySelectorAll('.katex').length).toBe(0);
        expect(code.container.querySelector('code')?.textContent).toBe('price=$5; max=$10');
        code.unmount();

        const mixed = render(<MarkdownRenderer content={'It costs $5, and the area is $x^2$ for $a + b$.'} />);
        expect(mixed.container.querySelectorAll('.katex').length).toBe(2);
        expect(mixed.container.textContent).toContain('It costs $5, and the area is');
    });
});

