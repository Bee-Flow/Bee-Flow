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
});
