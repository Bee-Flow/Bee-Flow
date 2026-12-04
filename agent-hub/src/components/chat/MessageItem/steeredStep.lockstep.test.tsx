import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { describeChatTool } from './chatToolCallDisplay';
import PdfCheckLine, { type PdfCheck } from './PdfCheckLine';

/**
 * Lockstep with the server: the results here are the ones the server's own code made (its guards and the PDF
 * delivery), with the history row it keeps of each (server integrations/steeredRefusals.lockstep.test.js and
 * documentPdfDelivery.test.js write the two golden files). Each refusal that steers the model reads as the calm line of
 * its kind, live and after a reload; a PDF render that kept the delivered version, or reached the limit before any PDF,
 * reads as one line too; the card's fact check says the counts the server sent.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, '../../../../../server/integrations');

interface Row { name: string; args: Record<string, unknown>; status: string; resultPreview: string; steered?: string; failed?: boolean; [key: string]: unknown }
interface Case { kind?: string; case?: string; tool: string; result: Record<string, unknown>; row: Row }

const read = (file: string): Case[] => JSON.parse(fs.readFileSync(path.join(SERVER, file), 'utf8')) as Case[];
const REFUSALS = read('steeredRefusals.lockstep.golden.json');
const PDF = new Map(read('documentPdfDelivery.lockstep.golden.json').map((c) => [c.case, c]));

const LINE_OF_KIND: Record<string, string> = {
    own_file: 'Your own file is changed, not rebuilt',
    existing_document: 'Existing document used',
    selection: 'Kept to your selection',
    picture: 'Picture left as it was',
};

const pdfCase = (name: string): Case => {
    const found = PDF.get(name);
    if (!found) throw new Error(`no case ${name} in the golden`);
    return found;
};
const live = (c: Case) => describeChatTool({ name: c.tool, args: {}, status: 'done' }, { result: c.result });
const stored = (c: Case) => describeChatTool(c.row);

describe('the server\'s steering refusals in the chat', () => {
    it('has every kind the server gives', () => {
        expect([...new Set(REFUSALS.map((c) => c.kind))].sort()).toEqual(Object.keys(LINE_OF_KIND).sort());
    });

    it.each(REFUSALS.map((c, i) => [`${i + 1} ${c.kind} (${c.tool})`, c] as const))('%s: one calm line, live and stored', (_label, c) => {
        const line = LINE_OF_KIND[c.kind ?? ''];
        for (const shown of [live(c), stored(c)]) {
            expect(shown).toMatchObject({ status: 'steered', title: line, detail: '', error: null });
        }
        expect(c.row.failed).toBeUndefined();
    });
});

describe('the server\'s PDF results in the chat', () => {
    it('a kept version names the version that stays, live and from the stored preview', () => {
        for (const name of ['kept', 'limitKept']) {
            const c = pdfCase(name);
            expect(live(c)).toMatchObject({ status: 'steered', title: 'Version 1 stays the delivered PDF', detail: '' });
            expect(stored(c)).toMatchObject({ status: 'steered', title: 'Version 1 stays the delivered PDF' });
        }
    });

    it('the render limit before any PDF says the limit, not a delivered PDF that does not exist', () => {
        const c = pdfCase('limitNone');
        expect(live(c)).toMatchObject({ status: 'steered', title: 'Limit for this answer reached' });
        expect(stored(c)).toMatchObject({ status: 'steered', title: 'Limit for this answer reached' });
    });

    it('a delivered PDF is a made PDF, and its card says the counts of renamed labels and added texts', async () => {
        const c = pdfCase('delivered');
        expect(live(c).status).not.toBe('steered');
        expect(stored(c).status).not.toBe('steered');
        const check = (c.result.file as { check: PdfCheck }).check;
        const counts = check.counts ?? {};
        const user = userEvent.setup();
        render(<PdfCheckLine check={check} />);
        const warn = screen.getByTestId(counts.missing ? 'pdf-check-warn' : 'pdf-check-changes');
        expect(warn).toHaveTextContent(`Offerte.pdf: ${counts.changedLabels} labels renamed, ${counts.added} texts added`);
        await user.click(screen.getByRole('button', { name: /labels renamed/ }));
        for (const label of check.changedLabels ?? []) expect(warn).toHaveTextContent(`Label renamed: ${label.text} → ${label.now}`);
        for (const added of check.added ?? []) expect(warn).toHaveTextContent(`Added: ${added.text}`);
    });
});
