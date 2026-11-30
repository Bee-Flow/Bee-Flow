/**
 * "Report a problem": a member tells their own organisation's administrators that something did not work, and the
 * administrators triage it in the admin dashboard (Organisation › Reports). Available on every plan: it is how a
 * member reaches their own administrators, not answer-quality analytics.
 *
 * What a report holds:
 *   - the member's description, and optionally the conversation they chose to attach; both sealed under the
 *     organisation's encryption for message content (./sealedText.mts), the conversation removed after the
 *     retention (./retention.mts);
 *   - `context`, attached automatically and built from an ALLOW-LIST below: the screen, the app version, the agent
 *     and model, reference numbers of failed requests (the correlation ids the server logged), and the step timings
 *     of the last answer. Ids and numbers, never content.
 *
 * Nothing of a report leaves Bee Flow. The administrators are told in the app (a notification), and the member is
 * told when it is marked solved.
 */

import { createRequire } from 'node:module';
import type { ProblemReportStore, ReportRow, ReportStatus } from '../../stores/problemReportStore.mts';
import type { PrivacyTimingStore, TimingSummary } from '../../stores/privacyTimingStore.mts';
import type { SealOwner } from './sealedText.mts';

const nodeRequire = createRequire(import.meta.url);

export interface ReportMessage {
    role: string;
    content: string;
    timestamp?: string | number | null;
}

export interface ReportInput {
    comment: string;
    conversationId?: string | null;
    conversation?: ReportMessage[] | null;
    correlationIds?: string[] | null;
    screen?: string | null;
    agentId?: string | null;
    agentName?: string | null;
    model?: string | null;
    timings?: Array<{ stage: string; ms: number }> | null;
}

export interface ReportDeps {
    store: Pick<ProblemReportStore, 'create' | 'listForOrg' | 'getForOrg' | 'setStatus' | 'orgAdminIds'>;
    timings: Pick<PrivacyTimingStore, 'summary'>;
    seal: (text: string | null, owner: SealOwner, aad: string) => Promise<string | null>;
    open: (stored: unknown, owner: SealOwner, aad: string) => Promise<string | null>;
    notify: (n: { userId: string; category: string; title: string; message: string; link: string | null }) => Promise<unknown>;
    appVersion: string;
}

const MAX_TIMINGS = 20;
const MAX_REFS = 10;

/** The AAD of a sealed field of a report: bound to the report and the field. */
export const reportAad = (id: string, field: 'comment' | 'snapshot') => `bfreport:v1:${id}:${field}`;

const shortText = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** The context stored with a report: named fields only, ids and numbers. */
export function reportContext(input: ReportInput, appVersion: string): Record<string, unknown> {
    const refs = (input.correlationIds || []).map((r) => shortText(r, 80)).filter((r): r is string => !!r);
    const timings = (input.timings || [])
        .filter((t) => t && typeof t.stage === 'string' && Number.isFinite(t.ms))
        .slice(0, MAX_TIMINGS)
        .map((t) => ({ stage: t.stage.slice(0, 40), ms: Math.max(0, Math.round(t.ms)) }));
    return {
        appVersion,
        screen: shortText(input.screen, 200),
        agentId: shortText(input.agentId, 200),
        agentName: shortText(input.agentName, 200),
        model: shortText(input.model, 200),
        references: [...new Set(refs)].slice(0, MAX_REFS),
        timings,
    };
}

/** The conversation as it is stored: role and text of each message, nothing else. */
function snapshotText(conversation: ReportMessage[] | null | undefined): string | null {
    if (!Array.isArray(conversation) || conversation.length === 0) return null;
    return JSON.stringify(conversation.map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp ?? null })));
}

export async function submitReport(p: { orgId: string; userId: string; input: ReportInput }, deps: ReportDeps): Promise<{ id: string }> {
    const owner: SealOwner = { userId: p.userId, orgId: p.orgId };
    // The id is minted here so the sealed fields can be bound to it.
    const id = (nodeRequire('node:crypto') as typeof import('node:crypto')).randomUUID();
    const comment = await deps.seal(p.input.comment, owner, reportAad(id, 'comment'));
    const snapshot = await deps.seal(snapshotText(p.input.conversation), owner, reportAad(id, 'snapshot'));
    await deps.store.create({
        id, organizationId: p.orgId, userId: p.userId, comment: comment ?? '',
        conversationId: shortText(p.input.conversationId, 200), snapshot, context: reportContext(p.input, deps.appVersion),
    });
    for (const adminId of await deps.store.orgAdminIds(p.orgId)) {
        if (adminId === p.userId) continue;
        await deps.notify({
            userId: adminId, category: 'heads_up', title: 'A member reported a problem',
            message: 'Open the report in the admin dashboard to see what happened.', link: '/app/admin/organisation/reports',
        }).catch(() => undefined);
    }
    return { id };
}

export interface ReportView extends ReportRow {
    /** The description; null when it cannot be opened. */
    comment: string;
    commentUnreadable: boolean;
}

export async function listReports(orgId: string, status: ReportStatus | undefined, deps: ReportDeps): Promise<{ reports: ReportView[]; timing: TimingSummary }> {
    const rows = await deps.store.listForOrg(orgId, { status });
    const reports: ReportView[] = [];
    for (const r of rows) {
        const comment = await deps.open(r.comment, { userId: r.userId, orgId }, reportAad(r.id, 'comment'));
        reports.push({ ...r, comment: comment ?? '', commentUnreadable: comment === null });
    }
    return { reports, timing: await deps.timings.summary(orgId) };
}

/** The attached conversation of a report of the organisation: null when there is no such report or no conversation. */
export async function reportConversation(orgId: string, id: string, deps: ReportDeps): Promise<ReportMessage[] | null> {
    const row = await deps.store.getForOrg(orgId, id);
    if (!row || !row.snapshot) return null;
    const text = await deps.open(row.snapshot, { userId: row.userId, orgId }, reportAad(id, 'snapshot'));
    if (text === null) return null;
    try {
        const parsed: unknown = JSON.parse(text);
        return Array.isArray(parsed) ? parsed as ReportMessage[] : null;
    } catch {
        return null;
    }
}

/** Move a report on; the member hears when it is solved. Null when the organisation has no such report. */
export async function setReportStatus(orgId: string, id: string, status: ReportStatus, deps: ReportDeps): Promise<ReportRow | null> {
    const before = await deps.store.getForOrg(orgId, id);
    if (!before) return null;
    const row = await deps.store.setStatus(orgId, id, status);
    if (row && status === 'solved' && before.status !== 'solved' && row.userId) {
        await deps.notify({
            userId: row.userId, category: 'info', title: 'Your reported problem is solved',
            message: 'Your administrator marked the problem you reported as solved.', link: null,
        }).catch(() => undefined);
    }
    return row;
}

/** The dependencies on the server. */
export function serverReportDeps(): ReportDeps {
    const sealed = nodeRequire('./sealedText.mts') as typeof import('./sealedText.mts');
    const { problemReports } = nodeRequire('../../stores/problemReportStore.mts') as typeof import('../../stores/problemReportStore.mts');
    const { privacyTimings } = nodeRequire('../../stores/privacyTimingStore.mts') as typeof import('../../stores/privacyTimingStore.mts');
    const notifications = nodeRequire('../../stores/notificationStore.js') as { createNotification: ReportDeps['notify'] };
    const keys = sealed.requestSealDeps();
    return {
        store: problemReports(),
        timings: privacyTimings(),
        seal: (text, owner, aad) => sealed.sealText(text, owner, aad, keys),
        open: (stored, owner, aad) => sealed.openText(stored, owner, aad, keys),
        notify: (n) => notifications.createNotification(n),
        appVersion: (nodeRequire('../../utils/buildInfo.js') as { APP_BUILD_SHA: string }).APP_BUILD_SHA,
    };
}
