import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import PdfCheckLine, { type PdfCheck } from './PdfCheckLine';

/**
 * The fact check on a PDF card with the server's newer fields: labels the new PDF renamed and texts it added are
 * points to look at (listed like "Missing: …"), the line says the counts, and a check without the new fields reads
 * as before.
 */
const NEWER: PdfCheck = {
    ok: false, source: 'Offerte.pdf', facts: 14, kept: 13,
    missing: [{ kind: 'text', text: 'De meterkast is leeg bij aankomst.' }], changed: [], fewer: [], reworded: [], placeholders: [],
    changedLabels: [{ kind: 'text', text: 'Prijs', now: 'Prijs excl. btw' }, { kind: 'text', text: 'Totaal', now: 'Totaal\tbedrag' }],
    added: [{ kind: 'text', text: 'Naam en datum' }],
    wordForWord: false,
    counts: { missing: 1, changed: 0, changedLabels: 2, added: 1, reworded: 0 },
};

describe('PdfCheckLine with renamed labels and added texts', () => {
    it('says the counts on its line and lists renamed labels and added texts when opened', async () => {
        const user = userEvent.setup();
        render(<PdfCheckLine check={NEWER} />);
        const warn = screen.getByTestId('pdf-check-warn');
        expect(warn).toHaveTextContent('Checked against Offerte.pdf: 2 labels renamed, 1 text added, 1 missing');
        await user.click(screen.getByRole('button', { name: /2 labels renamed/ }));
        expect(warn).toHaveTextContent('Missing: De meterkast is leeg bij aankomst.');
        expect(warn).toHaveTextContent('Label renamed: Prijs → Prijs excl. btw');
        expect(warn).toHaveTextContent('Label renamed: Totaal → Totaal bedrag');
        expect(warn).toHaveTextContent('Added: Naam en datum');
    });

    it('a text added alone is a calm summary of what changed, not a warning: nothing of the original is lost', () => {
        render(<PdfCheckLine check={{ ok: true, source: 'Offerte.pdf', facts: 14, kept: 14, added: [{ kind: 'text', text: 'Naam en datum' }], wordForWord: false, counts: { missing: 0, changed: 0, changedLabels: 0, added: 1, reworded: 0 } }} />);
        expect(screen.queryByTestId('pdf-check-warn')).toBeNull();
        expect(screen.getByTestId('pdf-check-changes')).toHaveTextContent('Compared with Offerte.pdf: 1 text added');
    });

    it('an edit (a value changed, a text added) reads as a calm summary that opens to the list', async () => {
        const user = userEvent.setup();
        render(<PdfCheckLine check={{ ok: false, source: 'Offerte.pdf', facts: 14, kept: 13, missing: [], changed: [{ kind: 'amount', text: '€ 1.500,00', now: '€ 1.550,00' }], added: [{ kind: 'text', text: 'Korting' }], counts: { missing: 0, changed: 1, changedLabels: 0, added: 1, reworded: 0 } }} />);
        expect(screen.queryByTestId('pdf-check-warn')).toBeNull();
        const line = screen.getByTestId('pdf-check-changes');
        expect(line).toHaveTextContent('Compared with Offerte.pdf: 1 text added, 1 changed');
        await user.click(screen.getByRole('button', { name: /1 changed/ }));
        expect(line).toHaveTextContent('Changed: € 1.500,00 → € 1.550,00');
    });

    it('something of the original missing, or a placeholder left, stays a warning', () => {
        render(<PdfCheckLine check={{ ok: false, source: 'Offerte.pdf', facts: 14, missing: [], changed: [{ text: 'a', now: 'b' }], placeholders: ['[person_1]'] }} />);
        expect(screen.getByTestId('pdf-check-warn')).toBeTruthy();
    });

    it('counts beyond the capped lists come from `counts`', () => {
        render(<PdfCheckLine check={{ ...NEWER, counts: { missing: 1, changed: 0, changedLabels: 25, added: 1, reworded: 0 } }} />);
        expect(screen.getByTestId('pdf-check-warn')).toHaveTextContent('25 labels renamed, 1 text added, 1 missing');
    });

    it('a check without the newer fields reads as before', () => {
        render(<PdfCheckLine check={{ ok: false, source: 'Offerte.pdf', facts: 14, missing: [{ text: 'x' }], changed: [{ text: 'a', now: 'b' }] }} />);
        expect(screen.getByTestId('pdf-check-warn')).toHaveTextContent('Checked against Offerte.pdf: 2 things to look at');
    });
});
