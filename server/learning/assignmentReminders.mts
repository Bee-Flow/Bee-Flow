/**
 * Reminders about assigned training, run from the Learning Center's daily nudge tick (jobs/learningNudge.js), under
 * its advisory lock and its "Learning module active" check.
 *
 * Who hears: a person an assignment reaches who has not finished it (overall status not done and not unavailable,
 * learning/assignments.mts), while the assignment's reminder window is open (until 30 days after the due date, or
 * 60 days after it was made without one; stores/learningAssignmentStore.mts `listRemindable`). An assignment whose
 * admin switched reminders off is never in that list.
 *
 * How often: at most once per LEARNING_ASSIGNMENT_REMIND_EVERY_DAYS (default 7) per person and assignment. The first
 * reminder is the notice that the training was assigned. At most LEARNING_ASSIGNMENT_REMINDERS_PER_TICK reminders a
 * day (default 200, 0 = unlimited): whoever is left is reached on the next tick, since only the people written to
 * get a new mark.
 *
 * What: a bell notification in the Learning category, and an e-mail to the person themselves when the instance has
 * a service mailbox. Both carry only the training's title and the due date, in the person's language (their account
 * language, read per person: the member rows of the org loader do not carry it; a built-in course or path by its
 * catalogue title). The mark is written only after the bell landed (the nudge job's contract), so a failed write is
 * retried tomorrow.
 *
 * A suspended account (auth/accountStatusGate.js) is not reminded: that person cannot sign in to do the training.
 */

import { createRequire } from 'node:module';
import type { LearningAssignment, LearningAssignmentStore } from '../stores/learningAssignmentStore.mts';
import {
    appliesTo, assignmentCourses, courseProgress, isPastDue, overallStatus, targetTitle, targetTitleKey,
    type AssignmentMember, type CourseRef, type ProgressMap, type VisibleByCourse,
} from './assignments.mts';

const nodeRequire = createRequire(import.meta.url);
const { isLoginBlockedAccount } = nodeRequire('../auth/accountStatusGate') as { isLoginBlockedAccount: (u: unknown) => boolean };
const DAY_MS = 24 * 60 * 60 * 1000;

type Env = Record<string, string | undefined>;

export function reminderSettings(env: Env = process.env): { perTick: number; everyDays: number } {
    const { envCap } = nodeRequire('../utils/envNumber.mts') as { envCap: (n: string, f: number, e?: Env) => number };
    const everyDays = envCap('LEARNING_ASSIGNMENT_REMIND_EVERY_DAYS', 7, env);
    return { perTick: envCap('LEARNING_ASSIGNMENT_REMINDERS_PER_TICK', 200, env), everyDays: everyDays >= 1 ? everyDays : 7 };
}

export interface ReminderMember extends AssignmentMember {
    user?: { email?: string | null; preferredLocale?: string | null; status?: string | null } | null;
}

export interface OrgLearningData {
    members: ReminderMember[];
    courses: CourseRef[];
    progressByUser: Record<string, ProgressMap>;
    visibleByUser: Record<string, VisibleByCourse>;
}

export interface ReminderMessage {
    userId: string;
    email: string | null;
    locale: string;
    /** The English title; a built-in course or path also has its catalogue key, translated when the text is made. */
    title: string;
    titleKey: string | null;
    dueDate: string | null;
    overdue: boolean;
}

export interface ReminderDeps {
    store: LearningAssignmentStore;
    loadOrgLearning: (orgId: string) => Promise<OrgLearningData>;
    /** The language a person reads Bee Flow in; null or a failure falls back to the member row, then English. */
    localeOf?: (userId: string) => Promise<string | null>;
    /** Rings the bell; throws when it did not land. */
    notify: (msg: ReminderMessage) => Promise<void>;
    /** Best effort; never throws. */
    mail: (msg: ReminderMessage) => Promise<void>;
    env?: Env;
    log?: { warn: (msg: string) => void };
}

export interface ReminderResult { reminded: number; skipped: number; errors: number }

function byOrg(assignments: readonly LearningAssignment[]): Map<string, LearningAssignment[]> {
    const out = new Map<string, LearningAssignment[]>();
    for (const a of assignments) {
        const list = out.get(a.orgId) || [];
        list.push(a);
        out.set(a.orgId, list);
    }
    return out;
}

interface OrgRun {
    data: OrgLearningData;
    marks: Map<string, number>;
    now: number;
    everyDays: number;
}

/** The reminder this member is due about this assignment, or null (not reached, suspended, finished, cannot open it, or too soon). */
function dueReminder(a: LearningAssignment, m: ReminderMember, courses: CourseRef[], run: OrgRun): ReminderMessage | null {
    if (!appliesTo(a, m) || isLoginBlockedAccount(m.user)) return null;
    const items = courses.map((c) => courseProgress(c, run.data.progressByUser[m.id] || {}, run.data.visibleByUser[m.id], a.dueDate, run.now));
    const status = overallStatus(items);
    if (status === 'done' || status === 'unavailable') return null;
    const last = run.marks.get(`${a.id}\u0000${m.id}`);
    if (last !== undefined && run.now - last < run.everyDays * DAY_MS) return null;
    return {
        userId: m.id,
        email: m.user?.email || m.email || null,
        locale: m.user?.preferredLocale || 'en',
        title: targetTitle(a, run.data.courses),
        titleKey: targetTitleKey(a, run.data.courses),
        dueDate: a.dueDate,
        overdue: isPastDue(a.dueDate, run.now),
    };
}

async function localeFor(m: ReminderMember, deps: ReminderDeps): Promise<string> {
    const own = deps.localeOf ? await deps.localeOf(m.id).catch(() => null) : null;
    return own || m.user?.preferredLocale || 'en';
}

/** Bell first, then the mark, then the mail: a bell that did not land leaves no mark. True when it landed. */
async function deliver(a: LearningAssignment, msg: ReminderMessage, now: number, deps: ReminderDeps): Promise<boolean> {
    try {
        await deps.notify(msg);
        await deps.store.markReminded(a.id, msg.userId, new Date(now));
    } catch (err) {
        deps.log?.warn(`[learningNudge] assignment reminder failed: ${(err as Error).message}`);
        return false;
    }
    await deps.mail(msg);
    return true;
}

async function loadOrg(orgId: string, list: LearningAssignment[], deps: ReminderDeps): Promise<{ data: OrgLearningData; marks: Map<string, number> } | null> {
    try {
        const data = await deps.loadOrgLearning(orgId);
        const marks = new Map((await deps.store.reminderMarks(list.map((a) => a.id))).map((m) => [`${m.assignmentId}\u0000${m.userId}`, Date.parse(m.lastSentAt)]));
        return { data, marks };
    } catch (err) {
        deps.log?.warn(`[learningNudge] assignments of an organisation could not be read: ${(err as Error).message}`);
        return null;
    }
}

export async function runAssignmentReminders({ now = Date.now(), deps }: { now?: number; deps: ReminderDeps }): Promise<ReminderResult> {
    const result: ReminderResult = { reminded: 0, skipped: 0, errors: 0 };
    const { perTick, everyDays } = reminderSettings(deps.env);
    const capped = () => perTick > 0 && result.reminded >= perTick;
    for (const [orgId, list] of byOrg(await deps.store.listRemindable(new Date(now)))) {
        if (capped()) break;
        const loaded = await loadOrg(orgId, list, deps);
        if (!loaded) { result.errors += 1; continue; }
        const run: OrgRun = { ...loaded, now, everyDays };
        for (const a of list) {
            const courses = assignmentCourses(a, loaded.data.courses);
            for (const m of loaded.data.members) {
                if (capped()) break;
                if (!appliesTo(a, m)) continue;
                const msg = dueReminder(a, m, courses, run);
                if (msg) msg.locale = await localeFor(m, deps);
                const outcome = msg ? (await deliver(a, msg, now, deps) ? 'reminded' : 'errors') : 'skipped';
                result[outcome] += 1;
            }
        }
    }
    return result;
}

// ── The real bell and mail ───────────────────────────────────────────────

type Translate = (locale: string, key: string, vars?: Record<string, unknown>) => Promise<string>;
const translate: Translate = (...args) => (nodeRequire('../i18n/translate') as { translate: Translate }).translate(...args);

/** The title in the reader's language: a built-in course or path through its catalogue key, else as stored. */
async function localTitle(msg: ReminderMessage, tr: Translate): Promise<string> {
    if (!msg.titleKey) return msg.title;
    const text = await tr(msg.locale, msg.titleKey);
    return text && text !== msg.titleKey ? text : msg.title;
}

/** The sentences of a reminder in the person's language. */
export async function reminderText(msg: ReminderMessage, tr: Translate = translate) {
    const t = (key: string, vars?: Record<string, unknown>) => tr(msg.locale, `learn_admin.remind.${key}`, vars);
    const title = await localTitle(msg, tr);
    const when = !msg.dueDate ? await t('no_due')
        : msg.overdue ? await t('overdue', { date: msg.dueDate })
            : await t('due', { date: msg.dueDate });
    return {
        subject: await t('subject', { title }),
        heading: await t('heading'),
        intro: await t('intro', { title }),
        when,
        cta: await t('cta'),
        footer: await t('footer'),
    };
}

async function realNotify(msg: ReminderMessage): Promise<void> {
    const words = await reminderText(msg);
    const appPaths = nodeRequire('../utils/appPaths') as { learningSettingsPath: () => string };
    const notificationStore = nodeRequire('../stores/notificationStore') as {
        createNotification: (n: { userId: string; category: string; title: string; message: string; link: string }) => Promise<unknown>;
    };
    await notificationStore.createNotification({
        userId: msg.userId, category: 'learning', title: words.heading, message: `${words.intro} ${words.when}`, link: appPaths.learningSettingsPath(),
    });
}

function esc(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function realMail(msg: ReminderMessage): Promise<void> {
    if (!msg.email) return;
    const log = nodeRequire('../telemetry/log') as { warn: (m: string) => void };
    try {
        const transport = nodeRequire('../utils/emailTransport') as {
            getServiceEmailConfig: () => Promise<{ configured?: boolean }>;
            sendServiceEmail: (m: { to: string; subject: string; text: string; html: string }) => Promise<{ success?: boolean; error?: string } | null>;
        };
        if (!(await transport.getServiceEmailConfig())?.configured) return;
        const words = await reminderText(msg);
        const appPaths = nodeRequire('../utils/appPaths') as { clientHost: () => string; learningSettingsPath: () => string };
        const url = `${appPaths.clientHost()}${appPaths.learningSettingsPath()}`;
        const { _renderEmailShell } = nodeRequire('../utils/emailTemplates') as {
            _renderEmailShell: (o: { title: string; intro: string; body: string; ctaLabel: string; ctaUrl: string; footer: string }) => string;
        };
        // The shell escapes title and button itself and puts intro, body and footer in as HTML: those are escaped here.
        const html = _renderEmailShell({ title: words.heading, intro: esc(words.intro), body: esc(words.when), ctaLabel: words.cta, ctaUrl: url, footer: esc(words.footer) });
        const text = `${words.intro}\n\n${words.when}\n\n${words.cta}: ${url}\n\n${words.footer}`;
        const sent = await transport.sendServiceEmail({ to: msg.email, subject: words.subject, text, html });
        if (sent && sent.success === false) log.warn(`[learningNudge] assignment reminder mail not sent: ${sent.error || 'unknown error'}`);
    } catch (err) {
        log.warn(`[learningNudge] assignment reminder mail not sent: ${(err as Error).message}`);
    }
}

/** The deps of the real job. */
export function realReminderDeps(): ReminderDeps {
    const { learningAssignmentStore } = nodeRequire('../stores/learningAssignmentStore.mts') as typeof import('../stores/learningAssignmentStore.mts');
    const { loadOrgLearning } = nodeRequire('./orgOverview') as { loadOrgLearning: (orgId: string) => Promise<OrgLearningData> };
    const { localeOfPerson } = nodeRequire('../i18n/bellWords.mts') as typeof import('../i18n/bellWords.mts');
    return {
        store: learningAssignmentStore(),
        loadOrgLearning,
        localeOf: (userId) => localeOfPerson(userId),
        notify: realNotify,
        mail: realMail,
        log: nodeRequire('../telemetry/log') as { warn: (m: string) => void },
    };
}
