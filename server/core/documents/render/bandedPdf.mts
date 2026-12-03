/**
 * The PDF of a designed document with its page header and footer (./pageHeader.mts, ./pageFooter.mts): Chromium draws
 * them in the page margins, which the lift has already grown through the document's `@page` rule.
 *
 * A header that shows from page 2 on (class `doc-header-rest`) cannot be asked of Chromium: its header template is
 * drawn on every page. The PDF is then made twice with the same page geometry, once without the header and once with
 * it, and the first page of the first replaces the first page of the second.
 */
import type { LiftedFooter } from './pageFooter.mts';
import type { LiftedHeader } from './pageHeader.mts';

/** What printing needs of a Playwright page. */
export interface PrintPage {
    pdf(options: Record<string, unknown>): Promise<Buffer>;
}

const BLANK = '<span></span>';

type PdfLib = typeof import('pdf-lib');
const pdfLib = async (): Promise<PdfLib> => (await import('pdf-lib')) as PdfLib;

/** The PDF with the header on every page, its first page taken from the PDF without a header. */
export async function withoutHeaderOnFirstPage(withHeader: Buffer, withoutHeader: Buffer): Promise<Buffer> {
    const { PDFDocument } = await pdfLib();
    const base = await PDFDocument.load(withHeader, { updateMetadata: false });
    const plain = await PDFDocument.load(withoutHeader, { updateMetadata: false });
    if (base.getPageCount() !== plain.getPageCount() || base.getPageCount() < 2) return withHeader;
    const [first] = await base.copyPages(plain, [0]);
    base.insertPage(0, first as NonNullable<typeof first>);
    base.removePage(1);
    return Buffer.from(await base.save({ useObjectStreams: false }));
}

/** Print the page with the lifted footer and header; `warn` hears of a merge that failed (the header then shows on page 1 too). */
export async function printWithBands(
    page: PrintPage,
    { footer, header }: { footer: Pick<LiftedFooter, 'template'> | null; header: Pick<LiftedHeader, 'template' | 'firstPageOnly'> | null },
    warn: (message: string) => void = () => {},
): Promise<Buffer> {
    const base = { preferCSSPageSize: true, margin: { top: '0', right: '0', bottom: '0', left: '0' }, printBackground: true };
    const options = (withHeader: boolean) => ({
        ...base,
        displayHeaderFooter: !!footer || (withHeader && !!header),
        headerTemplate: withHeader && header ? header.template : BLANK,
        footerTemplate: footer ? footer.template : BLANK,
    });
    if (!header?.firstPageOnly) return page.pdf(options(true));
    const plain = await page.pdf(options(false));
    let full: Buffer | null = null;
    try {
        const { PDFDocument } = await pdfLib();
        if ((await PDFDocument.load(plain, { updateMetadata: false })).getPageCount() < 2) return plain;
        full = await page.pdf(options(true));
        return await withoutHeaderOnFirstPage(full, plain);
    } catch (e) {
        warn(`the header could not be left off page 1: ${(e as Error).message}`);
        return full ?? page.pdf(options(true));
    }
}
