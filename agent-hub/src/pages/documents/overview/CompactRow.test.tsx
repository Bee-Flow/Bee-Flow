import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MiddleName } from './CompactRow';

/** The name in the narrow column: cut in the middle, the end and the extension in sight, no gap where it is cut. */
describe('a name cut in the middle', () => {
    const parts = (name: string) => Array.from(render(<MiddleName name={name} />).container.querySelectorAll('span > span')).map((s) => s.textContent);

    it('keeps the space between two words at the end of the first part, so the cut never shows a gap', () => {
        const [head, tail] = parts('Notulen 12 nov.docx');
        expect(tail).toBe('nov.docx');
        expect(head).toBe('Notulen 12 ');
    });

    it('the first part keeps its spaces in sight, so a name that fits reads as written', () => {
        const { container } = render(<MiddleName name="Notulen 12 nov.docx" />);
        expect(container.querySelector('span > span')?.className).toContain('whitespace-pre');
        expect(container.textContent).toBe('Notulen 12 nov.docx');
    });

    it('a name without a cut in a space keeps its last characters and the extension together', () => {
        expect(parts('Jaarrekening.docx')).toEqual(['Jaarreke', 'ning.docx']);
    });
});
