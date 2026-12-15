import { createRequire } from 'node:module';
import { validFixture } from '../shared/appDefinition/localFiles.mjs';

/** Screen tests only. A file selection contains bare fixture names. There is
 * no path, URL, caller-supplied payload or read from the user's file system. */
export type FileStep = { pickFiles: string; files: string[] } | { download: string; name: string };
type Fixture = { name: string; mimeType: string; buffer: Buffer };
interface Download {
    suggestedFilename(): string;
    url(): string;
    failure(): Promise<string | null>;
    delete(): Promise<void>;
}
export interface FilePage {
    locator(selector: string): { first(): {
        click(o: { timeout: number }): Promise<void>;
        setInputFiles(files: Fixture[], o: { timeout: number }): Promise<void>;
    } };
    waitForEvent(name: 'download', o: { timeout: number }): Promise<Download>;
}

// The frontend also typechecks the journey contract with only its own
// dependencies installed. Load the server PDF writer only for a PDF fixture.
const nodeRequire = createRequire(import.meta.url);
interface SamplePdf {
    addPage(size: [number, number]): { drawText(text: string): void };
    save(): Promise<Uint8Array>;
}
type PdfWriter = { PDFDocument: { create(options: { updateMetadata: boolean }): Promise<SamplePdf> } };

async function fixture(name: string): Promise<Fixture> {
    if (!validFixture(name)) throw new Error('Invalid fixture name');
    if (/\.pdf$/i.test(name)) {
        const { PDFDocument } = nodeRequire('pdf-lib') as PdfWriter;
        const doc = await PDFDocument.create({ updateMetadata: false });
        doc.addPage([200, 200]).drawText('Sample');
        return { name, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
    }
    if (/\.csv$/i.test(name)) return { name, mimeType: 'text/csv', buffer: Buffer.from('value\nsample\n') };
    if (/\.json$/i.test(name)) return { name, mimeType: 'application/json', buffer: Buffer.from('{"value":"sample"}') };
    return { name, mimeType: 'text/plain', buffer: Buffer.from('sample') };
}

export async function playFileStep(page: FilePage, step: FileStep, timeout: number) {
    const node = 'pickFiles' in step ? step.pickFiles : step.download;
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(node)) throw new Error('Invalid file control');
    const target = '[data-node-id="' + node + '"] ';
    if ('pickFiles' in step) {
        if (!step.files.length || step.files.length > 25) throw new Error('Choose 1 to 25 fixtures');
        const files = await Promise.all(step.files.map(fixture));
        await page.locator(target + 'input[data-local-files="picker"]').first().setInputFiles(files, { timeout });
        return;
    }
    // Only the explicit originals button of an isolated collection can be
    // confirmed here. Never confirm an app action or allow a custom selector.
    await page.locator(target + '[data-file-download="originals"]').first().click({ timeout });
    const [download] = await Promise.all([
        page.waitForEvent('download', { timeout }),
        page.locator('[data-testid="confirm-dialog-confirm"]').first().click({ timeout }),
    ]);
    try {
        if (!download.url().startsWith('blob:') || download.suggestedFilename() !== step.name || await download.failure()) {
            throw new Error('The local download did not match the expected ZIP.');
        }
    } finally { await download.delete(); }
}
