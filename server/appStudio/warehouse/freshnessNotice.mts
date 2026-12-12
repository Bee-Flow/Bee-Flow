/**
 * The notice of a change of freshness: ONE notification in the app and ONE mail to the owner, which
 * say the name of the table and how far behind it is, nothing else (no app, no source, no value of a
 * row). The words are in the owner's language (studio_warehouse.fresh_*).
 */

import { createRequire } from 'node:module';
import { minutesBehind } from './freshness.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;


type Mail = { to: string; subject: string; html: string; text: string };

export interface NoticeDeps {
    notify(n: { userId: string; category: string; title: string; message: string; link: string; words: { title: { id: string; vars: Obj }; message: { id: string; vars: Obj } } }): Promise<unknown>;
    getUser(userId: string): Promise<{ email?: string | null } | null>;
    localeOf(userId: string): Promise<string>;
    translate(locale: string, key: string, vars?: Obj): Promise<string>;
    sendMail(mail: Mail): Promise<unknown>;
    mailConfigured(): Promise<boolean>;
    log: { warn(m: string): void };
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The English words of a change of state: only the table's name and how far behind it is. */
export function noticeWords(state: 'late' | 'fresh', table: string, minutes: number): { title: string; message: string } {
    return state === 'late'
        ? { title: `${table} is behind`, message: `${table} is ${minutes} min behind.` }
        : { title: `${table} is up to date`, message: `${table} is up to date again (${minutes} min behind).` };
}

export function defaultNoticeDeps(): NoticeDeps {
    const email = () => nodeRequire('../../utils/emailTransport.js') as { sendServiceEmail: (m: Mail) => Promise<unknown>; getServiceEmailConfig: () => Promise<{ configured: boolean }> };
    return {
        notify: (n) => (nodeRequire('../../stores/notificationStore') as { createNotification: NoticeDeps['notify'] }).createNotification(n),
        getUser: (id) => (nodeRequire('../../stores/userStore.js') as { getUser: NoticeDeps['getUser'] }).getUser(id),
        localeOf: (id) => (nodeRequire('../../i18n/bellWords.mts') as typeof import('../../i18n/bellWords.mts')).localeOfPerson(id),
        translate: (locale, key, vars) => (nodeRequire('../../i18n/translate.js') as { translate: NoticeDeps['translate'] }).translate(locale, key, vars),
        sendMail: (mail) => email().sendServiceEmail(mail),
        mailConfigured: async () => (await email().getServiceEmailConfig()).configured,
        log: nodeRequire('../../telemetry/log') as { warn(m: string): void },
    };
}

async function said(deps: NoticeDeps, locale: string, key: string, vars: Obj, english: string): Promise<string> {
    try {
        const text = await deps.translate(locale, key, vars);
        return text && text !== key ? text : english;
    } catch {
        return english;
    }
}

/** One notice in the app and one mail to the owner for a change of state; a failing part is logged, never thrown. */
export async function sendFreshnessNotice(c: { ownerId: string; appId: string; state: 'late' | 'fresh'; table: string; lagSeconds: number }, deps: NoticeDeps = defaultNoticeDeps()): Promise<void> {
    const minutes = minutesBehind(c.lagSeconds);
    const english = noticeWords(c.state, c.table, minutes);
    const vars = { table: c.table, minutes };
    const titleKey = `studio_warehouse.fresh_${c.state}_title`;
    const messageKey = `studio_warehouse.fresh_${c.state}_message`;
    try {
        await deps.notify({
            userId: c.ownerId, category: 'heads_up', title: english.title, message: english.message, link: `/app/studio/apps/${encodeURIComponent(c.appId)}`,
            words: { title: { id: titleKey, vars }, message: { id: messageKey, vars } },
        });
    } catch (e) { deps.log.warn(`[warehouse-freshness] the notice for ${c.appId} failed: ${(e as Error)?.message}`); }
    try {
        const user = await deps.getUser(c.ownerId);
        if (!user?.email || !(await deps.mailConfigured())) return;
        const locale = await deps.localeOf(c.ownerId);
        const subject = await said(deps, locale, titleKey, vars, english.title);
        const body = await said(deps, locale, messageKey, vars, english.message);
        await deps.sendMail({ to: user.email, subject, text: body, html: `<p>${escapeHtml(body)}</p>` });
    } catch (e) { deps.log.warn(`[warehouse-freshness] the mail for ${c.appId} failed: ${(e as Error)?.message}`); }
}
