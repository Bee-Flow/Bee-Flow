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

    it('escapes a dollar that is money, so it is not paired into a formula', () => {
        expect(normalizeMath('Bedrag € 12.500 en $5 and $10')).toBe('Bedrag € 12.500 en \\$5 and \\$10');
        expect(normalizeMath('$0,25 … $1,50')).toBe('\\$0,25 … \\$1,50');
        expect(normalizeMath('between $1.200 and $1.500 per month')).toBe('between \\$1.200 and \\$1.500 per month');
        expect(normalizeMath('US$ 5')).toBe('US\\$ 5');
        expect(normalizeMath('| Basic | $5 | $10 |')).toBe('| Basic | \\$5 | \\$10 |');
        expect(normalizeMath('Costs $5, and $x^2$ grows')).toBe('Costs \\$5, and $x^2$ grows');
    });

    it('keeps real math, display math, escaped dollars and code with a dollar as written', () => {
        const same = ['Take $x^2$ and $a + b$.', 'Block $$a + b$$ here', 'Already \\$5 escaped', 'Run `echo $HOME $PATH` now', '```sh\necho $5 $10\n```'];
        for (const text of same) expect(normalizeMath(text)).toBe(text);
    });

    it('leaves an indented code block alone, and keeps escaping in the indented paragraph of a list item', () => {
        const block = 'Run this:\n\n    echo $5 $10\n    echo $HOME\n\nIt costs $5 or $10.';
        expect(normalizeMath(block)).toBe('Run this:\n\n    echo $5 $10\n    echo $HOME\n\nIt costs \\$5 or \\$10.');
        expect(normalizeMath('- Basic\n\n    from $5 to $10')).toBe('- Basic\n\n    from \\$5 to \\$10');
        expect(normalizeMath('A long line that wraps\n    with $5 and $10 next')).toBe('A long line that wraps\n    with \\$5 and \\$10 next');
    });

    it('stays fast on a long text with a dollar sign on every line', () => {
        const rows = Array.from({ length: 20000 }, (_, i) => 'item' + i + ',$' + i).join('\n');
        const started = performance.now();
        const out = normalizeMath(rows);
        expect(performance.now() - started).toBeLessThan(1500);
        expect(out.startsWith('item0,\\$0\nitem1,\\$1\n')).toBe(true);
    });

    it('does not look for a close beyond the longest inline formula', () => {
        const long = '$' + 'a'.repeat(450) + '$';
        expect(normalizeMath(long).startsWith('\\$a')).toBe(true);
    });
});
