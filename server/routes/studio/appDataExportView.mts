/**
 * POST /api/studio-apps/:id/data/export-view: download what one visual of a screen shows, as CSV or
 * a spreadsheet file.
 *
 * THE FILE IS THE SCREEN'S OWN READ. The request carries the read the visual makes (a measure
 * query, a matrix, the rows behind a number) and it goes through the one runner every read of a
 * screen goes through (appStudio/dataReadRunner.js runBatch), as the person who asks: their
 * role, their row rules, the filters of their screen, the columns their role may see. There is no
 * second, wider query and never an owner's read; a builder in the designer exports as a person of
 * the app, like the other reads of a report screen.
 *
 * Gates, in this order: the app is visible to the person; the switch of report delivery is on for
 * the organisation; the role is not `public` (an anonymous visitor has no route here at all: the
 * public surface has its own router that does not carry this one); the visual is in the app, shows
 * to the role, and the owner made it exportable (`exportable`); the read is that visual's own read
 * (appStudio/reports/exportRead.mts: its measures, splits and layout, its filters with the values
 * of their formulas, and the filters of the screen; nothing wider), else 403. Then the caps: the rows
 * (STUDIO_REPORT_EXPORT_MAX_ROWS) and the bytes of the file (STUDIO_REPORT_EXPORT_MAX_BYTES), refused
 * with a sentence and never cut. Every export is one audit line: who, which app and visual, which
 * format, how many rows. No value.
 */

import { createRequire } from 'node:module';

import { measureLimit } from '../../core/dataEngine/measures/measureLimits.mts';
import { reportDeliveryOffSentence, REPORT_DELIVERY_OFF } from '../../appStudio/reports/reportSwitch.mts';
import { REPORT_AUDIT, recordReportEvent } from '../../appStudio/reports/reportAudit.mts';
import { exportableNode } from '../../appStudio/reports/exportableNode.mts';
import { ownExportRead } from '../../appStudio/reports/exportRead.mts';
import { safeLocale, tableOf, toCsv, toXlsx, type ExportLabels } from '../../appStudio/reports/exportTable.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };

type Obj = Record<string, unknown>;
type Req = { body?: Obj; params: { id: string }; session?: { user?: { id?: string } } };
type Res = { locals?: { buildRole?: string }; setHeader: (k: string, v: string) => void; end: (b: Buffer) => void; status: (n: number) => { json: (b: unknown) => void } };

/** The kinds of read a visual makes that a file can hold. */
export const EXPORT_READ_KINDS: readonly string[] = Object.freeze(['measures', 'measureMatrix', 'measureRows']);

const FORMATS = Object.freeze({
    csv: { mime: 'text/csv; charset=utf-8', ext: 'csv' },
    xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
});

const context = () => nodeRequire('./appDataContext.js') as {
    resolveDataContext: (req: unknown, res: unknown, o?: Obj) => Promise<Obj | null>;
};
const runner = () => nodeRequire('../../appStudio/dataReadRunner.js') as { runBatch: (ctx: unknown, reads: Obj[]) => Promise<Array<{ ok: boolean; data?: unknown; status?: number; code?: string; error?: string }>> };

const fileName = (name: unknown, ext: string): string => `${String(name || 'report').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'report'}.${ext}`;

const rowCount = (kind: string, answer: unknown): number => {
    const rows = answer && typeof answer === 'object' ? (answer as Obj).rows : null;
    return Array.isArray(rows) ? rows.length : 0;
};

/** The labels of the file the client sends in the person's language: a few short words, nothing else. */
function labelsOf(raw: unknown): Partial<ExportLabels> {
    if (!raw || typeof raw !== 'object') return {};
    const out: Partial<ExportLabels> = {};
    for (const key of ['total', 'subtotal', 'yes', 'no'] as const) {
        const v = (raw as Obj)[key];
        if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, 40);
    }
    return out;
}

/** The app's own number format (currency and its decimals), which a measure without its own falls back on. */
const appFormatOf = (def: unknown): { currency?: unknown; currencyDecimals?: unknown } => {
    const format = def && typeof def === 'object' ? (def as Obj).format : null;
    return format && typeof format === 'object' ? { currency: (format as Obj).currency, currencyDecimals: (format as Obj).currencyDecimals } : {};
};

type ExportApp = { id: string; name?: string; userId: string; organizationId?: string | null; definition?: unknown; publishedDefinition?: unknown };
type ExportCtx = Obj & { app: ExportApp; role?: string | null; viewerId?: unknown };

/** The gates before anything is read: the switch, the role `public`, the kind of read, a visual that offers an export to this role, and its own read. */
async function assertMayExport(ctx: ExportCtx, res: Res, body: Obj): Promise<{ kind: string; nodeId: string; definition: unknown; read: Obj }> {
    const off = await reportDeliveryOffSentence(ctx.app.organizationId ?? null);
    if (off) throw new HttpError(403, REPORT_DELIVERY_OFF, off);
    // The role `public` never exports: the file would leave the page for anyone who holds its address.
    if (ctx.role === 'public') throw new HttpError(403, 'export_not_public', 'A public page cannot export a report.');
    const kind = String((body.read as Obj).kind ?? '');
    if (!EXPORT_READ_KINDS.includes(kind)) throw new HttpError(422, 'export_kind', 'This part of the screen cannot be exported.');
    const nodeId = String(body.nodeId ?? '');
    // The owner and a builder try the draft; everyone else uses what is published.
    const asDraft = ctx.role === 'owner' || res.locals?.buildRole === 'builder';
    const definition = asDraft ? ctx.app.definition ?? ctx.app.publishedDefinition : ctx.app.publishedDefinition;
    const node = exportableNode(definition, nodeId, ctx.role ?? null);
    if (!node) throw new HttpError(403, 'export_not_offered', 'This part of the screen does not offer an export to you.');
    const read = ownExportRead(node, body.read);
    if (!read) throw new HttpError(403, 'export_read_not_own', 'An export holds what this part of the screen reads, and this request asks for more.');
    return { kind, nodeId, definition, read };
}

/** The answer of the screen's own read, as this person: the same runner every read of a screen goes through. */
async function readAsPerson(ctx: ExportCtx, read: Obj): Promise<unknown> {
    const [answer] = await runner().runBatch(ctx, [{ ...read, id: 'export' }]);
    if (answer?.ok) return answer.data;
    throw new HttpError(answer?.status && answer.status >= 400 && answer.status < 600 ? answer.status : 422, answer?.code ?? 'export_read_failed', answer?.error ?? 'The data of this part could not be read.');
}

const tooLarge = (what: string, count: number, unit: string, max: number, env: string): Error =>
    new HttpError(413, 'export_too_large', `This export ${what} ${count} ${unit}, more than the ${max} an export may hold (${env} on this installation). Narrow it with a filter.`);

export async function exportView(req: Req, res: Res): Promise<void> {
    const found = await context().resolveDataContext(req, res, { asApp: true });
    if (!found) return;
    const ctx = found as ExportCtx;
    const body = (req.body ?? {}) as Obj;
    const { kind, nodeId, definition, read } = await assertMayExport(ctx, res, body);
    const data = await readAsPerson(ctx, read);

    const rows = rowCount(kind, data);
    const maxRows = measureLimit('exportRows');
    if (rows > maxRows) throw tooLarge('has', rows, 'rows', maxRows, 'STUDIO_REPORT_EXPORT_MAX_ROWS');

    const format = body.format === 'xlsx' ? 'xlsx' : 'csv';
    const locale = safeLocale(body.locale);
    const table = tableOf(kind, data, { locale, labels: labelsOf(body.labels), app: appFormatOf(definition) });
    const file = format === 'xlsx' ? await toXlsx(table, String(body.name || ctx.app.name || 'Report')) : toCsv(table, locale);
    const maxBytes = measureLimit('exportBytes');
    if (file.length > maxBytes) throw tooLarge('is', file.length, 'bytes', maxBytes, 'STUDIO_REPORT_EXPORT_MAX_BYTES');

    await recordReportEvent(REPORT_AUDIT.EXPORTED, ctx.app, String(ctx.viewerId ?? req.session?.user?.id ?? ''), { nodeId, kind, format, rows });
    res.setHeader('Content-Type', FORMATS[format].mime);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName(body.name || ctx.app.name, FORMATS[format].ext)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(file);
}
