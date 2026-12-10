/**
 * The training record (AI literacy, EU AI Act art. 4) as a download: reads the record (learning/trainingRecord.mts),
 * words it in the reader's language, and renders CSV or a PDF on the shared browser the certificates render on.
 * Shared by the Learning Center admin route (routes/ai/learningTeam.mts) and the Compliance Center route
 * (routes/compliance/trainingRecord.mts).
 */

import { createRequire } from 'node:module';
import type { Response } from 'express';
import {
    loadTrainingRecord, recordCsv, recordHtml, recordWords,
    type RecordWords, type TrainingRecordRow,
} from '../learning/trainingRecord.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { contentDisposition } = nodeRequire('../core/http/contentDisposition.js') as { contentDisposition: (name: string) => string };

type BrowserContext = { newPage: () => Promise<{ setContent: (html: string, o: unknown) => Promise<unknown>; pdf: (o: unknown) => Promise<Buffer> }> };

/** The record as a PDF (A4 landscape), on the shared browser, with no network. */
export async function recordPdf(rows: readonly TrainingRecordRow[], words: RecordWords): Promise<Buffer> {
    const browserProvider = nodeRequire('../services/browserProvider') as { withContext: <T>(o: unknown, fn: (c: BrowserContext) => Promise<T>) => Promise<T> };
    const { blockContextNetwork } = nodeRequire('../core/http/browserRouteGuard') as { blockContextNetwork: (c: BrowserContext) => Promise<void> };
    const html = recordHtml(rows, words);
    return browserProvider.withContext({}, async (context) => {
        await blockContextNetwork(context);
        const page = await context.newPage();
        await page.setContent(html, { waitUntil: 'networkidle' });
        return page.pdf({
            format: 'A4', landscape: true, printBackground: true,
            margin: { top: '14mm', bottom: '14mm', left: '12mm', right: '12mm' },
        });
    });
}

export interface RecordQuery {
    format: 'csv' | 'pdf';
    from?: string;
    to?: string;
}

/** The file for a request: body, content type and a download name. */
export async function trainingRecordFile(orgId: string, query: RecordQuery, locale: string): Promise<{ body: string | Buffer; contentType: string; filename: string }> {
    const from = query.from || null;
    const to = query.to || null;
    const userStore = nodeRequire('../stores/userStore') as { getOrganization: (id: string) => Promise<{ name?: string } | null> };
    const [rows, org] = await Promise.all([loadTrainingRecord(orgId, { from, to }), userStore.getOrganization(orgId).catch(() => null)]);
    const now = Date.now();
    const words = await recordWords(locale, { orgName: org?.name || '', from, to, now });
    const stamp = new Date(now).toISOString().slice(0, 10);
    if (query.format === 'pdf') {
        return { body: await recordPdf(rows, words), contentType: 'application/pdf', filename: `training-record-${stamp}.pdf` };
    }
    return { body: recordCsv(rows, words), contentType: 'text/csv; charset=utf-8', filename: `training-record-${stamp}.csv` };
}

export type TrainingRecordFile = typeof trainingRecordFile;

/** Answers a request with the file: checks the period, sets the download headers and sends the body. */
export async function sendTrainingRecord(
    res: Response, orgId: string, query: RecordQuery, locale: string, makeFile: TrainingRecordFile = trainingRecordFile,
): Promise<void> {
    if (query.from && query.to && query.from > query.to) throw new HttpError(400, 'bad_range', 'The start date is after the end date.');
    const file = await makeFile(orgId, query, locale);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition(file.filename));
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.body);
}
