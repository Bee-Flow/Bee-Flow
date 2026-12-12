/**
 * The notifications of building an app with several people, through the product's notification
 * helper (stores/notificationStore createNotification: the bell, in the recipient's language; it
 * sends no mail):
 *
 *   builderAdded    the new builder: who added them, with a link that opens the app in the Studio
 *   changesHeld     the owner: a builder's changes wait for them, with a link to the app's builders
 *   changeDecided   the builder: the owner applied or turned down their change (with the owner's reason)
 *   builderRemoved  the builder the owner took off the app: they are not a builder of it now (no notice when they left)
 *   waitingSettled  the owner: once nothing of the app waits any more, the "a change waits" notices go
 *
 * Every notice names the app and the people by the names they have in the product and nothing
 * else; nothing leaves the product. A failing notice is logged, never a reason to undo the change.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Vars = Record<string, string | number>;
export type Notice = {
    userId: string; category: string; title: string; message: string; link: string;
    words: { title: { id: string; vars: Vars }; message: { id: string; vars: Vars } };
};
export type NoticeDeps = {
    notify: (n: Notice) => Promise<unknown>;
    /** Remove a person's notices that open this link (stores/notificationStore deleteUserNotificationsByLink). */
    forget?: (userId: string, link: string) => Promise<unknown>;
    nameOf: (userId: string) => Promise<string>;
    warn: (m: string) => void;
};
export type NoticeApp = { id: string; name?: string | null; userId: string };

/** Where a notice opens the app: its editor in the Studio. */
export const appLink = (appId: string): string => `/app/studio/apps/${encodeURIComponent(appId)}`;
/** Where a notice opens the app's builders and the changes that wait: the Builders tab of its Roles view. */
export const buildersLink = (appId: string): string => `${appLink(appId)}/builders`;

/**
 * Make the notice (the names it needs are looked up here) and send it. Anything that fails on the way
 * is logged and never thrown: the change the notice is about is done already.
 */
async function send(deps: NoticeDeps, appId: string, make: () => Promise<Notice>): Promise<void> {
    try { await deps.notify(await make()); } catch (e) { deps.warn(`[studio-builders] a notice about ${appId} failed: ${(e as Error)?.message}`); }
}

const appName = (app: NoticeApp): string => (app.name && app.name.trim()) || 'an app';

export async function builderAdded(app: NoticeApp, builderId: string, byId: string, deps: NoticeDeps = defaultNoticeDeps()): Promise<void> {
    await send(deps, app.id, async () => {
        const vars = { app: appName(app), name: await deps.nameOf(byId) };
        return {
            userId: builderId, category: 'info', link: appLink(app.id),
            title: `You now build ${vars.app}`,
            message: `${vars.name} added you as a builder of ${vars.app}. Open it in the Studio to change its screens and data next to them.`,
            words: { title: { id: 'studio_builders.notice_added_title', vars }, message: { id: 'studio_builders.notice_added_message', vars } },
        };
    });
}

export async function changesHeld(app: NoticeApp, builderId: string, count: number, deps: NoticeDeps = defaultNoticeDeps()): Promise<void> {
    if (count < 1 || builderId === app.userId) return;
    await send(deps, app.id, async () => {
        const vars = { app: appName(app), name: await deps.nameOf(builderId), count };
        return {
            userId: app.userId, category: 'heads_up', link: buildersLink(app.id),
            title: `${vars.app}: a change waits for you`,
            message: count === 1
                ? `${vars.name} made a change to ${vars.app} that only you can apply. Open the app's builders to confirm or turn it down.`
                : `${vars.name} made ${count} changes to ${vars.app} that only you can apply. Open the app's builders to confirm or turn them down.`,
            // One change and several are two sentences (the key for several ends in _plural).
            words: { title: { id: 'studio_builders.notice_held_title', vars }, message: { id: count === 1 ? 'studio_builders.notice_held_message' : 'studio_builders.notice_held_message_plural', vars } },
        };
    });
}

export async function changeDecided(app: NoticeApp, builderId: string | null, verdict: 'confirmed' | 'rejected', reason: string, deps: NoticeDeps = defaultNoticeDeps()): Promise<void> {
    if (!builderId || builderId === app.userId) return;
    await send(deps, app.id, async () => {
        const vars = { app: appName(app), name: await deps.nameOf(app.userId), reason: reason.trim() };
        const key = verdict === 'confirmed' ? 'confirmed' : (vars.reason ? 'rejected_reason' : 'rejected');
        const english = {
            confirmed: `${vars.name} applied your change to ${vars.app}.`,
            rejected: `${vars.name} turned down your change to ${vars.app}.`,
            rejected_reason: `${vars.name} turned down your change to ${vars.app}: ${vars.reason}`,
        }[key];
        return {
            userId: builderId, category: verdict === 'confirmed' ? 'info' : 'heads_up', link: appLink(app.id),
            title: `${vars.app}: your change was ${verdict === 'confirmed' ? 'applied' : 'turned down'}`, message: english,
            words: { title: { id: `studio_builders.notice_${verdict}_title`, vars }, message: { id: `studio_builders.notice_${key}_message`, vars } },
        };
    });
}

/** Where a notice sends someone taken off the app's builders: the Studio's list of apps. */
export const studioListLink = '/app/studio/apps';

export async function builderRemoved(app: NoticeApp, builderId: string, byId: string, deps: NoticeDeps = defaultNoticeDeps()): Promise<void> {
    if (builderId === byId || builderId === app.userId) return;
    await send(deps, app.id, async () => {
        const vars = { app: appName(app), name: await deps.nameOf(byId) };
        return {
            userId: builderId, category: 'info', link: studioListLink,
            title: `You no longer build ${vars.app}`,
            message: `${vars.name} took you off the builders of ${vars.app}. You can still use the app if it is published to you.`,
            words: { title: { id: 'studio_builders.notice_removed_title', vars }, message: { id: 'studio_builders.notice_removed_message', vars } },
        };
    });
}

/** Nothing of the app waits for the owner any more: the notices that said a change waits go from their list. */
export async function waitingSettled(app: NoticeApp, deps: NoticeDeps = defaultNoticeDeps()): Promise<void> {
    if (!deps.forget) return;
    try { await deps.forget(app.userId, buildersLink(app.id)); } catch (e) { deps.warn(`[studio-builders] clearing the waiting notices of ${app.id} failed: ${(e as Error)?.message}`); }
}

export function defaultNoticeDeps(): NoticeDeps {
    const store = () => nodeRequire('../stores/notificationStore') as {
        createNotification: (n: Notice) => Promise<unknown>; deleteUserNotificationsByLink: (userId: string, link: string) => Promise<unknown>;
    };
    return {
        notify: (n) => store().createNotification(n),
        forget: (userId, link) => store().deleteUserNotificationsByLink(userId, link),
        nameOf: async (userId) => {
            const u = await (nodeRequire('../stores/userStore') as { getUser: (id: string) => Promise<Record<string, unknown> | null> }).getUser(userId);
            const { displayNameOf } = nodeRequire('../core/documents/documentPeople') as { displayNameOf: (u: Record<string, unknown>) => unknown };
            const name = u ? displayNameOf(u) : null;
            return (typeof name === 'string' && name.trim()) || 'Someone';
        },
        warn: (m) => (nodeRequire('../telemetry/log') as { warn: (m: string) => void }).warn(m),
    };
}
