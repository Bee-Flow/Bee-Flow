import { describe, expect, it } from 'vitest';
import { normalizeMath } from './normalizeMath';

describe('normalizeMath', () => {
    it('turns \\( \\) and \\[ \\] into inline and display math', () => {
        expect(normalizeMath('Rente \\(r = 0{,}004\\) per maand')).toBe('Rente $r = 0{,}004$ per maand');
        expect(normalizeMath('Dus:\n\\[ A = P \\cdot r \\]\nKlaar')).toBe('Dus:\n$$A = P \\cdot r$$\nKlaar');
    });

    it('wraps LaTeX in plain brackets as display math', () => {
        expect(normalizeMath('[ A = P \\cdot \\frac{r}{1-(1+r)^{-n}} ]')).toBe('$$A = P \\cdot \\frac{r}{1-(1+r)^{-n}}$$');
        expect(normalizeMath('[\\frac{0{,}004}{1-(1{,}004)^{-60}}]')).toBe('$$\\frac{0{,}004}{1-(1{,}004)^{-60}}$$');
    });

    it('wraps LaTeX in plain parentheses as inline math', () => {
        expect(normalizeMath('Dus (0{,}15 \\times 80 = 12) euro')).toBe('Dus $0{,}15 \\times 80 = 12$ euro');
        expect(normalizeMath('Dus ( 0{,}15 \\times 80 = 12 ).')).toBe('Dus $0{,}15 \\times 80 = 12$.');
    });

    it('keeps ordinary brackets, links, footnotes and placeholders', () => {
        const same = [
            'Zie [de pagina](https://x.nl/a_{b}) en [1] of [organization_33].',
            'Een zin (met een toelichting erbij) en [ook dit].',
            'Waarbij (de rente per maand \\times is bekend) blijft tekst.',
            'Bedrag € 12.500 en $5 and $10',
            'Pad C:\\temp\\file',
        ];
        for (const text of same) expect(normalizeMath(text)).toBe(text);
    });

    it('never touches fenced or inline code', () => {
        const fenced = 'Voor\n```latex\n\\[ x \\]\n(0{,}1 \\times 2)\n```\nNa';
        expect(normalizeMath(fenced)).toBe(fenced);
        const tilde = '~~~\n\\( a \\)\n~~~';
        expect(normalizeMath(tilde)).toBe(tilde);
        expect(normalizeMath('Typ `\\(x\\)` en `[a \\cdot b]` hier')).toBe('Typ `\\(x\\)` en `[a \\cdot b]` hier');
        expect(normalizeMath('Kies \\(x\\) en `\\(y\\)`')).toBe('Kies $x$ en `\\(y\\)`');
    });

    it('leaves a formula that is still arriving alone and does not throw', () => {
        for (const partial of ['Dus \\(0{,}15 \\ti', '[ A = \\frac{r}', '(0{,}15 \\times', 'Code\n```\n\\[ x', '\\[', '[', '(']) {
            expect(() => normalizeMath(partial)).not.toThrow();
            expect(normalizeMath(partial)).toBe(partial);
        }
    });

    it('does not rewrite math that is already in dollars', () => {
        const text = 'Al goed: $x = (0{,}1 \\times 2)$ en $$[a \\cdot b]$$';
        expect(normalizeMath(text)).toBe(text);
    });

    it('leaves plain text without backslashes untouched', () => {
        expect(normalizeMath('Gewoon (tekst) en [tekst]')).toBe('Gewoon (tekst) en [tekst]');
        expect(normalizeMath('')).toBe('');
    });
});
