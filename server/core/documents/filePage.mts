/**
 * A Word or PDF file as the body of a page. Runs in the document parse worker
 * (documentParser.parseAsPage), with everything that takes time in proportion
 * to the file: reading it, and measuring what came out. What leaves here fits
 * the page's size and is neither deep nor cut into more pieces than a person
 * writes, so the server's own thread can sanitise and store it.
 */

import { createRequire } from 'node:module';
import { measureHtml } from '../../utils/htmlNesting.mts';

const nodeRequire = createRequire(import.meta.url);
interface Mammoth { convertToHtml(input: { buffer: Buffer }, options?: { convertImage?: () => Promise<unknown[]> }): Promise<{ value: string }> }

export type FilePage = { html: string; picturesLeftOut: boolean } | { problem: 'unreadable' | 'too_large' };

const MAX_TAGS = 20_000;
const MAX_DEPTH = 60;

const bytes = (html: string) => Buffer.byteLength(html, 'utf8');

function measured(html: string, maxBytes: number, picturesLeftOut = false): FilePage {
    if (!html.trim()) return { problem: 'unreadable' };
    if (bytes(html) > maxBytes) return { problem: 'too_large' };
    const { tags, depth } = measureHtml(html, { maxTags: MAX_TAGS, maxDepth: MAX_DEPTH });
    return tags > MAX_TAGS || depth > MAX_DEPTH ? { problem: 'too_large' } : { html, picturesLeftOut };
}

/** A Word file keeps its headings, lists, tables and pictures; the pictures go when the page would not fit with them. */
async function wordPage(buffer: Buffer, maxBytes: number): Promise<FilePage> {
    const mammoth = nodeRequire('mammoth') as Mammoth;
    const { value } = await mammoth.convertToHtml({ buffer });
    if (bytes(value) <= maxBytes || !value.includes('<img')) return measured(value, maxBytes);
    const text = await mammoth.convertToHtml({ buffer }, { convertImage: async () => [] });
    return measured(text.value, maxBytes, true);
}

export async function fileAsPage(buffer: Buffer, filename: string, word: boolean, maxBytes: number): Promise<FilePage> {
    try {
        if (word) return await wordPage(buffer, maxBytes);
        const { pdfHtml, readPdf } = await import('./pdfPage.mts');
        return measured(pdfHtml(await readPdf(buffer)), maxBytes);
    } catch (e) {
        nodeRequire('../../telemetry/log').warn(`[filePage] could not read ${nodeRequire('../../telemetry/log').nameForLog(filename)}: ${(e as Error).message}`);
        return { problem: 'unreadable' };
    }
}
