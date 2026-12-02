import { describe, expect, it } from 'vitest';
import { foldText, paragraphBoxes, type TextRun } from './wordFlash';

const run = (text: string, y: number, x = 0.1, w = 0.8): TextRun => ({ text, box: [x, y, w, 0.02] });

describe('foldText', () => {
    it('keeps letters and digits only, NFKC and lower case', () => {
        expect(foldText('Beta­ling ver-\nzekering ﬁ 30 dagen!')).toBe('betalingverzekeringfi30dagen');
    });
});

describe('paragraphBoxes', () => {
    const runs = [
        run('1.', 0.10, 0.08, 0.02),
        run('Betaling binnen 30 dagen na de factuur-', 0.10),
        run('datum, zonder aftrek.', 0.12),
        run('Levering in week 12.', 0.16),
        run('Arbeidsongeschiktheids-', 0.20),
        run('verzekering', 0.22),
    ];

    it('finds a paragraph over lines and a hyphen, behind a list number, as one box', () => {
        const [found] = paragraphBoxes(runs, [{ ref: 'p:A', text: 'Betaling binnen 30 dagen na de factuurdatum, zonder aftrek.' }]);
        expect(found?.ref).toBe('p:A');
        const box = found?.box ?? [0, 0, 0, 0];
        expect(box[1]).toBeCloseTo(0.10);
        expect(box[1] + box[3]).toBeCloseTo(0.14);
    });

    it('a long hyphenated word, and a paragraph not on the page left out', () => {
        const found = paragraphBoxes(runs, [
            { ref: 'p:B', text: 'Arbeidsongeschiktheidsverzekering' },
            { ref: 'p:C', text: 'Nowhere on this page' },
        ]);
        expect(found.map((f) => f.ref)).toEqual(['p:B']);
        expect(found[0]?.box[1]).toBeCloseTo(0.20);
    });

    it('a paragraph that starts on this page and runs on, or ends at its top, is outlined where it is', () => {
        const start = paragraphBoxes([run('Intro.', 0.1), run('Een lange alinea die op deze', 0.9)], [{ ref: 'p:D', text: 'Een lange alinea die op deze pagina begint en op de volgende verder gaat.' }]);
        expect(start[0]?.box[1]).toBeCloseTo(0.9);
        const end = paragraphBoxes([run('pagina begint en op de volgende verder gaat.', 0.05), run('Next.', 0.2)], [{ ref: 'p:D', text: 'Een lange alinea die op deze pagina begint en op de volgende verder gaat.' }]);
        expect(end[0]?.box[1]).toBeCloseTo(0.05);
        expect(end[0]?.box[3]).toBeCloseTo(0.02);
    });
});
