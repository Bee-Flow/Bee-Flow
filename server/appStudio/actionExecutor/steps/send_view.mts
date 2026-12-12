/**
 * The executor of the `send_view` step (componentSpecs/steps/send_view.js): the delivery of a report.
 *
 * It runs in an action a trigger starts, as the app owner (triggers/unattendedIdentity.mts), and sends
 * from the owner's mailbox connection like `send_email`. What it adds is WHOSE EYES the report is read
 * with: every recipient gets their own mail, rendered from the numbers THEY may see.
 *
 *   1. The switch of report delivery is on for the organisation; the run is the owner's (role
 *      `owner`); the connection is a mailbox connector of the app.
 *   2. The addresses are resolved to people of the organisation (appStudio/reports/recipients.mts): an
 *      address outside it, an inactive account, a person who may not open the app or see the screen,
 *      and a person who switched the reports off are left out and counted.
 *   3. Per recipient: the digest of the screen read under that person's role and row rules
 *      (appStudio/reports/viewDigest.mts), or for a threshold the one measure they may see; the text in
 *      their language; the outbound privacy scan; the owner's daily mail allowance; the send.
 *   4. The result is counts: recipients, sent, refused by reason. No address, no value.
 *
 * Never throws: every failure is `{ ok: false, error, code }`. One recipient's failure does not stop
 * the rest. The step never runs in a saved test: the test answer is `capture` (the walker records it in
 * `sent` with the number of recipients; mcpRunHost.mts), and `refuseInTestWorld('mail')` stops a call
 * that got through anyway.
 */

import { createRequire } from 'node:module';

import { reportDeliveryOffSentence, REPORT_DELIVERY_OFF } from '../../reports/reportSwitch.mts';
import { deliveredKey } from '../../../stores/studioReportState.mts';
import { REPORT_AUDIT, recordReportEvent } from '../../reports/reportAudit.mts';
import { refusalCounts, realRecipientDeps, recipientCtx, resolveRecipients, type App, type Recipient, type RecipientDeps, type Refusal } from '../../reports/recipients.mts';
import { screenDigest, thresholdDigest, type Digest, type DigestLine } from '../../reports/viewDigest.mts';
import { safeLocale } from '../../reports/exportTable.mts';
import { findDefinitionScreen } from '../../reports/exportableNode.mts';
import { measureLimit } from '../../../core/dataEngine/measures/measureLimits.mts';
import { appLink } from '../../buildNotices.mts';
import type { MeasureReadDeps } from '../../measureRead.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Failure = { ok: false; error: string; code: string; retryable: boolean };
type Success = { ok: true; result: Obj };
type AppRow = App & { name?: string | null; publishedDefinition?: unknown };

type Mail = { to: string[]; subject: string; text: string; html: string };
export type SendViewDeps = {
    recipientDeps: () => RecipientDeps;
    findMailbox: (model: unknown, connectorId: unknown) => Obj | null;
    translate: (locale: string, key: string, vars?: Obj) => Promise<string>;
    /** Mailbox identity of the owner, the DLP scan, the daily allowance and the send itself. */
    send: (app: AppRow, connector: Obj, mail: Mail) => Promise<'sent' | 'blocked' | 'limit' | 'failed'>;
    baseUrl: () => string | null;
    sees: (o: unknown, role: string | null) => boolean;
    refuse: () => void;
    /** The reads of the measures (a test gives its own database). */
    measureDeps?: MeasureReadDeps;
    audit: typeof recordReportEvent;
    /** When this report was last delivered to these people (epoch ms), and the note that it just was. */
    lastDelivered: (key: string) => Promise<number | null>;
    markDelivered: (key: string, at: number) => Promise<void>;
    now: () => number;
};

const fail = (error: string, code: string): Failure => ({ ok: false, error, code, retryable: false });

export function realSendViewDeps(): SendViewDeps {
    return {
        recipientDeps: realRecipientDeps,
        findMailbox: (model, id) => (nodeRequire('../../connectors.js') as { findConnector: (m: unknown, i: unknown) => Obj | null }).findConnector(model, id),
        translate: (locale, key, vars) => (nodeRequire('../../../i18n/translate.js') as { translate: (l: string, k: string, v?: Obj) => Promise<string> }).translate(locale, key, vars),
        send: realSend,
        baseUrl: () => (nodeRequire('../../../utils/publicUrl.js') as { getPublicBaseUrl: () => string | null }).getPublicBaseUrl(),
        sees: (o, role) => (nodeRequire('../../runGateRules.js') as { roleAllows: (a: unknown, r: string | null) => boolean }).roleAllows(o, role),
        refuse: () => (nodeRequire('../../../utils/testWorld.mts') as { refuseInTestWorld: (via: string) => void }).refuseInTestWorld('mail'),
        audit: recordReportEvent,
        lastDelivered: async (key) => {
            const v = await configStore().getConfig(key);
            return v && typeof v === 'object' && typeof (v as Obj).at === 'number' ? (v as Obj).at as number : null;
        },
        markDelivered: (key, at) => configStore().setConfig(key, { at }),
        now: () => Date.now(),
    };
}

const configStore = () => nodeRequire('../../../stores/configStore') as { getConfig: (k: string) => Promise<unknown>; setConfig: (k: string, v: unknown) => Promise<void> };

/** The real send: the owner's mailbox, the privacy scan, the daily allowance, the ledger. */
async function realSend(app: AppRow, connector: Obj, mail: Mail): Promise<'sent' | 'blocked' | 'limit' | 'failed'> {
    const { resolveMailboxIdentity } = nodeRequire('../../mailboxIdentity.js') as { resolveMailboxIdentity: (c: Obj, o: Obj) => Promise<{ provider: string; tokens: unknown; onRefresh: unknown; mailbox: unknown; userId: string }> };
    // The mail sender the send_email step uses (the same module, so a mail of a delivery leaves the same way).
    const emailSend = (nodeRequire('../emailStep.js') as { emailSendModule: () => { sendMailMessage: (o: Obj) => Promise<{ providerMessageId?: string }> } }).emailSendModule();
    const dlp = nodeRequire('../outboundEmailDlp.js') as { screenOutboundEmail: (a: unknown, o: Obj) => Promise<{ blocked: boolean; outcome: string }>; logOutboundEmail: (a: unknown, o: Obj) => Promise<void> };
    const limits = nodeRequire('../../rateLimits.js') as { sendEmailDailyLimiter: { take: (k: string) => Promise<{ ok: boolean }> } };
    const screened = await dlp.screenOutboundEmail(app, { text: mail.text, subject: mail.subject });
    if (screened.blocked) return 'blocked';
    if (!(await limits.sendEmailDailyLimiter.take(`${app.userId}:${app.id}`)).ok) return 'limit';
    const identity = await resolveMailboxIdentity(connector, { app, viewerId: app.userId });
    const sent = await emailSend.sendMailMessage({
        provider: identity.provider, tokens: identity.tokens, onRefresh: identity.onRefresh, mailbox: identity.mailbox,
        to: mail.to, cc: [], subject: mail.subject, textBody: mail.text, htmlBody: mail.html, messageIdSeed: app.id, replyStrategy: 'reply',
    });
    await dlp.logOutboundEmail(app, { connectorId: connector.id, viewerUserId: app.userId, effectiveUserId: identity.userId, to: mail.to, subject: mail.subject, providerMessageId: sent.providerMessageId, dlpOutcome: screened.outcome });
    return 'sent';
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The mail of one recipient: its text and the same as plain HTML (everything from data is escaped). */
export function composeMail(parts: { heading: string; intro: string; lines: DigestLine[]; notes: string[]; linkText: string; link: string; stopText: string }): { text: string; html: string } {
    const body: string[] = [];
    if (parts.intro) body.push(parts.intro, '');
    let title: string | null = null;
    for (const line of parts.lines) {
        if (line.title !== title && line.title) body.push(line.title);
        title = line.title;
        body.push(`${line.name}: ${line.value}`);
    }
    if (parts.lines.length) body.push('');
    for (const note of parts.notes) body.push(note);
    if (parts.notes.length) body.push('');
    body.push(`${parts.linkText} ${parts.link}`, '', parts.stopText);
    const text = `${parts.heading}\n\n${body.join('\n')}`;
    const html = `<h2>${escapeHtml(parts.heading)}</h2>${body.map((l) => (l ? `<p>${escapeHtml(l)}</p>` : '')).join('')}`;
    return { text, html };
}

/** What a recipient's own language says around the numbers. */
async function wordsFor(deps: SendViewDeps, locale: string): Promise<{ t: (key: string, vars?: Obj) => Promise<string> }> {
    return { t: (key, vars) => deps.translate(locale, `studio_reports.delivery.${key}`, vars) };
}

type Run = { app: AppRow; model: unknown; step: Obj; deps: SendViewDeps; connector: Obj; def: unknown; trigger: Obj | null };

/** The digest of one recipient: for a screen its totals, for a threshold the one measure they may see (null: they may not see it). */
async function digestFor(run: Run, ctx: ReturnType<typeof recipientCtx>, opts: Parameters<typeof screenDigest>[3], screenName: string): Promise<{ digest: Digest; heading: string } | null> {
    if (run.step.content !== 'threshold') return { digest: await screenDigest(run.def, String(run.step.screenId), ctx, opts), heading: screenName };
    const crossed = run.trigger && isObj(run.trigger.measureThreshold) ? run.trigger.measureThreshold : null;
    const measure = crossed && typeof crossed.measure === 'string' ? crossed.measure : '';
    const line = measure ? await thresholdDigest(run.model, measure, ctx, opts) : null;
    return line ? { digest: { lines: [line], skipped: 0 }, heading: line.name } : null;
}

async function mailFor(run: Run, who: Recipient, screenName: string): Promise<{ mail: Mail; empty: boolean } | null> {
    const { app, step, deps } = run;
    const locale = safeLocale(who.user.preferredLocale ?? 'en');
    const words = await wordsFor(deps, locale);
    const fmt = isObj(run.def) && isObj(run.def.format) ? run.def.format : {};
    const opts = { locale, sees: deps.sees, deps: deps.measureDeps, app: { currency: fmt.currency, currencyDecimals: fmt.currencyDecimals } };
    // A recipient who may not see the measure of a threshold gets nothing at all.
    const made = await digestFor(run, recipientCtx(app, run.model, who), opts, screenName);
    if (!made) return null;
    const { digest, heading } = made;
    const own = typeof step.message === 'string' ? step.message.trim() : '';
    const { text, html } = composeMail({
        heading, intro: own || (step.content === 'threshold' ? await words.t('threshold_crossed', { name: heading }) : ''), lines: digest.lines,
        notes: digest.skipped ? [await words.t('some_not_included')] : [],
        linkText: await words.t('open_app'), link: `${deps.baseUrl() ?? ''}${appLink(app.id)}`, stopText: await words.t('stop_hint'),
    });
    const subject = typeof step.subject === 'string' && step.subject.trim() ? step.subject.trim().slice(0, 200) : heading;
    return { mail: { to: [who.email], subject, text, html }, empty: digest.lines.length === 0 };
}

/** The run is the owner's own: their role, and no one else's id. */
const isOwnersRun = (app: AppRow, ctx: Obj): boolean => ctx.role === 'owner' && !(isObj(ctx.viewer) && ctx.viewer.id !== app.userId);

/** The mailbox connection of the app this step sends from, or null. */
function mailboxOf(deps: SendViewDeps, model: unknown, step: Obj): Obj | null {
    const connector = deps.findMailbox(model, step.connectorId);
    return connector && connector.kind === 'mailbox' ? connector : null;
}

/** Whether this report went to these people too recently (a threshold is once per crossing and is never held back). */
async function heldBack(deps: SendViewDeps, key: string, content: string): Promise<boolean> {
    const gap = measureLimit('deliveryMinIntervalMinutes');
    if (content !== 'screen' || gap <= 0 || gap === Infinity) return false;
    const last = await deps.lastDelivered(key);
    return last !== null && deps.now() - last < gap * 60_000;
}

/** Why this run may not deliver at all (the switch, the owner, the mailbox, the screen or the threshold it is about), or what it is about. */
async function checkRun(app: AppRow, model: unknown, step: Obj, ctx: Obj, deps: SendViewDeps): Promise<Failure | { connector: Obj; screen: Obj | null; trigger: Obj | null; content: 'screen' | 'threshold' }> {
    const off = await reportDeliveryOffSentence(app.organizationId ?? null);
    if (off) return fail(off, REPORT_DELIVERY_OFF);
    // Only the owner's own unattended run delivers: a report is mailed with the owner's mailbox.
    if (!isOwnersRun(app, ctx)) return fail('A report is delivered by the owner of the app, from a trigger.', 'owner_only');
    const connector = mailboxOf(deps, model, step);
    if (!connector) return fail('This delivery is not connected to a mailbox of the app.', 'no_mailbox');
    const content = step.content === 'threshold' ? 'threshold' : 'screen';
    const trigger = isObj(ctx.trigger) ? ctx.trigger : null;
    const screen = content === 'screen' ? findDefinitionScreen(app.publishedDefinition, String(step.screenId ?? '')) : null;
    if (content === 'screen' && !screen) return fail('The screen of this delivery is not in the published app.', 'screen_gone');
    if (content === 'threshold' && !(trigger && isObj(trigger.measureThreshold))) return fail('A threshold delivery runs from a threshold trigger.', 'no_threshold');
    return { connector, screen, trigger, content };
}

/** Mail every resolved recipient their own report; the counts of what was left out grow in `refused`. */
async function deliver(run: Run, recipients: Recipient[], screenName: string, refused: Record<Refusal, number>): Promise<number> {
    let sent = 0;
    for (const [index, who] of recipients.entries()) {
        try {
            const made = await mailFor(run, who, screenName);
            // Nothing the person may see (a measure they cannot read, a screen with no number): nothing is sent.
            if (!made || made.empty) { refused.no_screen += 1; continue; }
            const outcome = await run.deps.send(run.app, run.connector, made.mail);
            if (outcome === 'sent') sent += 1;
            else if (outcome === 'blocked') refused.blocked += 1;
            else refused.send_failed += 1;
            if (outcome === 'limit') { refused.send_failed += recipients.length - index - 1; break; }
        } catch {
            refused.send_failed += 1;
        }
    }
    return sent;
}

export async function runSendView(app: AppRow, model: unknown, step: Obj, ctx: Obj, deps: SendViewDeps = realSendViewDeps()): Promise<Success | Failure> {
    deps.refuse();
    const checked = await checkRun(app, model, step, ctx, deps);
    if ('ok' in checked) return checked;
    const { connector, screen, trigger, content } = checked;

    // The shortest time between two deliveries of the same report to the same people.
    const sameAs = deliveredKey(app.id, hashOf(`${content}|${String(step.screenId ?? '')}|${JSON.stringify(Array.isArray(step.recipients) ? [...step.recipients].sort() : [])}`));
    if (await heldBack(deps, sameAs, content)) return { ok: true, result: { recipients: 0, sent: 0, refused: 0, reasons: { too_soon: 1 } } };
    const resolved = await resolveRecipients(app, model, step.recipients, screen, deps.recipientDeps());
    const refused = { ...resolved.refused };
    const run: Run = { app, model, step, deps, connector, def: app.publishedDefinition, trigger };
    const sent = await deliver(run, resolved.recipients, isObj(screen) && typeof screen.name === 'string' ? screen.name : String(step.screenId ?? ''), refused);
    if (content === 'screen' && sent > 0) await deps.markDelivered(sameAs, deps.now());
    // The audit line counts; it never names a person or holds a value.
    await deps.audit(REPORT_AUDIT.DELIVERED, app, app.userId, { content, screen: content === 'screen' ? String(step.screenId) : null, asked: resolved.asked, sent, refused: refusalCounts(refused) });
    return { ok: true, result: { recipients: resolved.asked, sent, refused: Object.values(refused).reduce((a, b) => a + b, 0), reasons: refusalCounts(refused) } };
}

const hashOf = (text: string): string => (nodeRequire('node:crypto') as typeof import('node:crypto')).createHash('sha256').update(text).digest('hex').slice(0, 24);
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The registry's executor entry (dispatch.js fileStepHandler). */
export async function runStep(app: AppRow, model: unknown, step: Obj, ctx: Obj): Promise<Success | Failure> {
    return runSendView(app, model, step ?? {}, ctx ?? {});
}
