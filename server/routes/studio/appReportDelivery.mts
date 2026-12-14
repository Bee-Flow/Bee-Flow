/**
 * The recipient's side of a report delivery (appStudio/reports/deliveryPreference.mts):
 *
 *   GET /:id/data/report-delivery/me   whether this person receives the app's reports by mail, and whether
 *                                      report delivery is switched on for the app's organisation
 *                                      (`available`: the editor offers a threshold trigger only then)
 *   PUT /:id/data/report-delivery/me   { deliver: boolean }: switch them off or on, for themselves only
 *
 * Any person who may open the app. A person changes their own preference and nobody else's: the id
 * is the session's, never the request's.
 */

import { createRequire } from 'node:module';

import { delivers, setDeliver } from '../../appStudio/reports/deliveryPreference.mts';
import { REPORT_AUDIT, recordReportEvent } from '../../appStudio/reports/reportAudit.mts';
import { reportDeliveryOffSentence } from '../../appStudio/reports/reportSwitch.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Req = { body?: Obj; params: { id: string }; session?: { user?: { id?: string } } };
type Res = { json: (b: unknown) => void };

type VisibleApp = { id: string; name?: string; userId: string; organizationId?: string | null; publishedDefinition?: unknown };
const loadVisibleApp = (req: unknown, res: unknown): Promise<VisibleApp | null> =>
    (nodeRequire('./appDataContext.js') as { loadVisibleApp: (a: unknown, b: unknown) => Promise<VisibleApp | null> }).loadVisibleApp(req, res);

/** Whether the published app mails reports at all: only then does a person need to be offered the switch. */
const mailsReports = (app: { publishedDefinition?: unknown }): boolean => typeof app.publishedDefinition === 'object' && app.publishedDefinition !== null && JSON.stringify(app.publishedDefinition).includes('"send_view"');

export async function getDeliveryPreference(req: Req, res: Res): Promise<void> {
    const app = await loadVisibleApp(req, res);
    if (!app) return;
    const available = (await reportDeliveryOffSentence(app.organizationId ?? null)) === null;
    res.json({ deliver: await delivers(app.id, String(req.session?.user?.id ?? '')), offered: mailsReports(app), available });
}

export async function deliveryPreference(req: Req, res: Res): Promise<void> {
    const app = await loadVisibleApp(req, res);
    if (!app) return;
    const userId = String(req.session?.user?.id ?? '');
    const deliver = (req.body as Obj).deliver === true;
    await setDeliver(app.id, userId, deliver);
    await recordReportEvent(REPORT_AUDIT.DELIVERY_PREFERENCE, app, userId, { deliver });
    res.json({ deliver });
}
