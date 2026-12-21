/**
 * Four eyes under the policy `block`: an acknowledgement, a changed expectation or "Publish
 * anyway" counts only when a second person gave it. That person holds the app builder role and is
 * never the one who made the change; the AI acting for X counts as X.
 *
 * The request is an approval (automation_approvals) with its own source `app_golive` and the
 * sentinel step id `app.golive` (the approvals check needs a step id for a source other than an
 * app run). Its context binds the decision to the proposed change, its audience and the lines it
 * acknowledges. Only a decision on the same subject by a different person with the role counts.
 *
 * Who holds the app builder role comes from the part that owns roles (setAppBuilderResolver).
 * Until it is there no one does, and `block` cannot be passed: the message says so.
 */

import { createRequire } from 'node:module';
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import type { ApprovalDecision } from '../../stores/studioApp/releaseRead.mts';
import type { Judgement } from './judge.mts';

const nodeRequire = createRequire(import.meta.url);

export const APPROVAL_SOURCE = 'app_golive';
export const APPROVAL_STEP = 'app.golive';
export const MAX_APPROVAL_LINES = 200;
const DECIDE_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;

type App = { id: string; userId: string; organizationId?: string | null; name?: string | null };
export type AppBuilderResolver = (app: App) => Promise<string[]>;

let resolver: AppBuilderResolver | null = null;

/** The part that owns roles says who builds an app (null: nobody yet). */
export function setAppBuilderResolver(fn: AppBuilderResolver | null): void {
    resolver = fn;
}

export async function appBuildersOf(app: App): Promise<string[]> {
    return resolver ? resolver(app) : [];
}

/**
 * Whether this person may decide `approval`: a request for a second person before an app is
 * published is decided by someone who holds the app's builder role now (the approvers were set
 * when it was asked, and one may have left the organisation or lost the right to build apps).
 * Any other approval: true (its own rules decide).
 */
export async function decidesSecondPerson(approval: { source?: string | null; studioAppId?: string | null; ownerId?: string | null; organizationId?: string | null }, userId: string): Promise<boolean> {
    if (approval.source !== APPROVAL_SOURCE) return true;
    if (!approval.studioAppId || !approval.ownerId) return false;
    const app = { id: approval.studioAppId, userId: approval.ownerId, organizationId: approval.organizationId ?? null };
    return (await appBuildersOf(app)).includes(userId);
}

export type ApprovalRow = { id: string; status: string; context: Record<string, unknown> | null; requestedBy: string | null; decidedBy: string | null };
export type ApprovalProof = Map<string, ApprovalDecision>;

/** Recheck just the decisions that the passed verdict relied on, once per approval. */
export function decisionsFor(j: Judgement, proof: ApprovalProof): ApprovalDecision[] {
    if (j.policy !== 'block') return [];
    const used = new Map<string, ApprovalDecision>();
    for (const line of j.lines) {
        const approval = proof.get(line.key);
        if (line.need === 'ack' && approval) used.set(approval.id, approval);
    }
    return [...used.values()];
}

export type SecondPersonPort = {
    listApprovals(appId: string): Promise<ApprovalRow[]>;
    createApproval(row: Record<string, unknown>): Promise<{ id: string } | null>;
};

/** The keys a second person acknowledged for `subject`, not counting the actor's own decisions. */
export async function secondAcks(app: App, subject: string, actorId: string, port: SecondPersonPort = defaultPort(), proof?: ApprovalProof): Promise<string[]> {
    const builders = new Set(await appBuildersOf(app));
    const out = new Set<string>();
    for (const a of await port.listApprovals(app.id)) {
        const ctx = a.context ?? {};
        if (a.status !== 'approved' || ctx.subject !== subject) continue;
        if (!a.decidedBy || a.decidedBy === actorId || a.decidedBy === a.requestedBy || !builders.has(a.decidedBy)) continue;
        const contextHash = proof ? hashDefinition(ctx) : '';
        for (const k of approvedKeys(ctx)) {
            if (out.has(k)) continue;
            proof?.set(k, { id: a.id, decidedBy: a.decidedBy, contextHash });
            out.add(k);
        }
    }
    return [...out];
}

export type AskResult = { ok: true; approvalId: string; approvers: number } | { ok: false; status: number; code: string; error: string };

/** A line the second person acknowledges, as the check says it: its English sentence, and its sentence by key. */
export type AskedLine = { key: string; text: string; msg?: unknown };

function reviewedKeys(lines: unknown): Set<string> {
    const shown = new Set<string>();
    for (const line of Array.isArray(lines) ? lines.slice(0, MAX_APPROVAL_LINES) : []) {
        if (typeof line?.key === 'string' && line.key && typeof line.text === 'string' && line.text.trim()) shown.add(line.key);
    }
    return shown;
}

/** Older requests could store more keys than the reviewer actually saw. */
function approvedKeys(ctx: Record<string, unknown>): string[] {
    const shown = reviewedKeys(ctx.lines);
    return Array.isArray(ctx.keys) ? ctx.keys.filter(k => shown.has(k)) : [];
}

/** Where the request sends the approver: the app in the Studio, where its check is. */
const appCheckLink = (appId: string): string => `/app/studio/apps/${encodeURIComponent(appId)}`;

/**
 * What the approver reads: every line they acknowledge, as the check says it (one per line, so a
 * value from the app reads as part of its own sentence), and the way to the app's check.
 */
/**
 * A sentence as plain text in the approval's details, which the approval screens show as rich
 * text: every character markdown gives a meaning is escaped, so a name or label from the app
 * (a link, emphasis, a heading) reads as the characters it is.
 */
export function plainMarkdown(text: string): string {
    return text.replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, (c) => `\\${c}`);
}

function detailsOf(app: App, lines: AskedLine[]): string {
    const body = lines.map((l) => `- ${plainMarkdown(l.text.replace(/\s+/g, ' ').trim())}`);
    return [...body, '', `Open the app to see its check: ${appCheckLink(app.id)}`].join('\n');
}

/** Asks the app builders other than the actor to acknowledge `keys` for `subject`. */
export async function askSecondPerson(app: App, actorId: string, input: { subject: string; keys: string[]; codes: Record<string, number>; lines?: AskedLine[] }, port: SecondPersonPort = defaultPort(), now = Date.now()): Promise<AskResult> {
    const others = (await appBuildersOf(app)).filter((id) => id !== actorId);
    if (!others.length) {
        return { ok: false, status: 409, code: 'golive.no_second_person', error: 'Under the policy "block" a second person with the app builder role acknowledges these changes, and this app has nobody else in that role.' };
    }
    const lines = input.lines ?? [];
    const shown = reviewedKeys(lines);
    if (!shown.size || shown.size !== lines.length || input.keys.length !== lines.length || lines.some((line, i) => line.key !== input.keys[i])) {
        return { ok: false, status: 409, code: 'golive.invalid_lines', error: 'Select the current check lines and ask for approval again.' };
    }
    const title = `Check before publishing "${app.name || 'an app'}"`;
    const details = detailsOf(app, lines);
    const row = await port.createApproval({
        source: APPROVAL_SOURCE, stepId: APPROVAL_STEP, studioAppId: app.id, organizationId: app.organizationId ?? null,
        automationTitle: title, prompt: title, detailsMd: details, ownerId: app.userId, requestedBy: actorId,
        // The lines by key as well: a screen that reads the request can say them in the approver's language.
        context: { subject: input.subject, keys: [...shown], lines: lines.map((l) => ({ key: l.key, text: l.text, ...(l.msg ? { msg: l.msg } : {}) })), link: appCheckLink(app.id) },
        approvers: others.map((userId) => ({ userId })), approvalRule: 'first',
        expiresAt: new Date(now + DECIDE_WITHIN_MS).toISOString(),
    });
    if (!row) return { ok: false, status: 503, code: 'golive.approval_failed', error: 'The request for a second person could not be created.' };
    return { ok: true, approvalId: row.id, approvers: others.length };
}

function defaultPort(): SecondPersonPort {
    const store = () => nodeRequire('../../stores/automationStore') as { createApproval(row: Record<string, unknown>): Promise<{ id: string } | null> };
    const reports = () => (nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts')).goLiveReportStore();
    return {
        listApprovals: (appId) => reports().approvalsOf(appId),
        createApproval: (row) => store().createApproval(row),
    };
}
