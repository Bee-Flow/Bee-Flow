/**
 * The notice of the watch after a go-live (./watch.mts): one notification in the app and one mail to
 * the app's owner. Both name the app, the actions that do worse and the code components that fail
 * more often (by their label), and nothing else: no error text, no value of a row, no person. The
 * words are in the owner's language (studio_tests.watch_*; with code components,
 * studio_code.watch_message_*: their errors are not in the runs, so the words point to the code).
 */

import { createRequire } from 'node:module';
import type { Notice } from './watch.mts';

const nodeRequire = createRequire(import.meta.url);

type Mail = { to: string; subject: string; html: string; text: string };

export type NoticeDeps = {
    notify: (n: { userId: string; category: string; title: string; message: string; link: string; words: { title: { id: string; vars: Record<string, unknown> }; message: { id: string; vars: Record<string, unknown> } } }) => Promise<unknown>;
    getUser: (userId: string) => Promise<{ email?: string | null } | null>;
    localeOf: (userId: string) => Promise<string>;
    translate: (locale: string, key: string, vars?: Record<string, unknown>) => Promise<string>;
    sendMail: (mail: Mail) => Promise<unknown>;
    mailConfigured: () => Promise<boolean>;
    clientHost: () => string;
    log: { warn(m: string): void };
};

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The key of the message: actions, code components, or both. */
function messageKey(n: Notice): string {
    if (!n.actions.length && !n.components?.length && n.tables?.length) return 'studio_warehouse.watch_message_tables';
    if (!n.components?.length) return 'studio_tests.watch_message';
    return n.actions.length ? 'studio_code.watch_message_both' : 'studio_code.watch_message_components';
}

/** The English words, also the fallback when a catalogue has no entry. */
export function noticeWords(n: Notice): { title: string; message: string } {
    const app = n.appName || 'An app';
    const since = `Since version ${n.version ?? '?'} of ${app} went live`;
    const components = (n.components ?? []).join(', ');
    const message = {
        'studio_tests.watch_message': `${since}, these actions do worse than before: ${n.actions.join(', ') || 'see the runs'}. Open the app's runs to look, or make the previous version live again in the version history.`,
        'studio_code.watch_message_components': `${since}, these code components fail more often than before: ${components}. Open the app in the Studio to look at their code, or make the previous version live again in the version history.`,
        'studio_warehouse.watch_message_tables': `${since}, these tables are behind the goal that was set for them: ${(n.tables ?? []).join(', ')}. Open the Sources tab to look, or make the previous version live again in the version history.`,
        'studio_code.watch_message_both': `${since}, these actions do worse than before: ${n.actions.join(', ')}, and these code components fail more often: ${components}. Open the app's runs and the code of those components to look, or make the previous version live again in the version history.`,
    }[messageKey(n)] ?? '';
    return { title: `${app}: the new live version does worse`, message };
}

async function say(deps: NoticeDeps, locale: string, key: string, vars: Record<string, unknown>, english: string): Promise<string> {
    try {
        const text = await deps.translate(locale, key, vars);
        return text && text !== key ? text : english;
    } catch {
        return english;
    }
}

/** One notification and one mail for `n`; a failing part is logged, never thrown. */
export async function sendWatchNotice(n: Notice, deps: NoticeDeps = defaultNoticeDeps()): Promise<void> {
    const english = noticeWords(n);
    const vars = { app: n.appName, version: n.version ?? '', actions: n.actions.join(', '), components: (n.components ?? []).join(', '), tables: (n.tables ?? []).join(', ') };
    const message = messageKey(n);
    const link = `/app/studio/apps/${encodeURIComponent(n.appId)}`;
    try {
        await deps.notify({
            userId: n.ownerId, category: 'heads_up', title: english.title, message: english.message, link,
            words: { title: { id: 'studio_tests.watch_title', vars }, message: { id: message, vars } },
        });
    } catch (e) { deps.log.warn(`[golive-watch] the notice for ${n.appId} failed: ${(e as Error)?.message}`); }
    try {
        const user = await deps.getUser(n.ownerId);
        if (!user?.email || !(await deps.mailConfigured())) return;
        const locale = await deps.localeOf(n.ownerId);
        const subject = await say(deps, locale, 'studio_tests.watch_title', vars, english.title);
        const body = await say(deps, locale, message, vars, english.message);
        const url = `${deps.clientHost()}${link}`;
        await deps.sendMail({ to: user.email, subject, text: `${body}\n\n${url}`, html: `<p>${escapeHtml(body)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>` });
    } catch (e) { deps.log.warn(`[golive-watch] the mail for ${n.appId} failed: ${(e as Error)?.message}`); }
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
        clientHost: () => (nodeRequire('../../utils/appPaths.js') as { clientHost: () => string }).clientHost(),
        log: nodeRequire('../../telemetry/log') as { warn(m: string): void },
    };
}
