/**
 * Hand a cowork over to a colleague (routes/coworkHandOverRoutes.js). The new owner gets the work, not the old owner's
 * history: a new item with the same brief and schedule, paused, and a copy of the plan in an automation of their own
 * that nobody has approved yet ("Needs you" asks them). The old item goes, with its runs: what those runs read and
 * produced was the old owner's, and it does not change hands.
 *
 *   - only within one organisation, and only to an active colleague;
 *   - an item that starts on a new mail is tied to its owner's mailbox and is not handed over;
 *   - nothing runs as the new owner until they have looked at it: the item is paused and the plan unapproved;
 *   - the plan goes as the export sanitiser leaves it (automation/portability.js buildExport, as for a template): no
 *     saved connection, no pinned output and no test data or trigger sample captured from the old owner's own data.
 */

import { createRequire } from 'node:module';

import { anchorOf } from '../stores/coworkClock.mts';
import type { SendsTo } from '../stores/coworkSetup.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { fallback } = nodeRequire('../utils/bestEffort.js') as { fallback: <T>(where: string, e: unknown, value: T) => T };
const DAY_MS = 86_400_000;

interface Item {
    id: string; userId: string; title?: string | null; prompt?: string | null; repeatInterval?: string | null; nextRunAt?: string | null;
    modelTier?: string | null; timezone?: string | null; toolsEnabled?: unknown; agentId?: string | null; daysOfWeek?: unknown;
    timeOfDay?: string | null; enabledApps?: unknown; triggerKind?: string | null; planAutomationId?: string | null;
    anchorDay?: number | null; monthlyBudget?: number | null; independence?: string | null; setup?: { sendsTo?: SendsTo | null; askFirst?: boolean | null } | null;
}
interface Person { id: string; organizationId?: string | null; status?: string | null; displayName?: string | null; username?: string | null }

export interface HandOverDeps {
    getUser: (id: string) => Promise<Person | null>;
    listMembers: (orgId: string) => Promise<Array<{ id: string; displayName?: string | null; username?: string | null }>>;
    store: {
        createSchedule: (fields: Record<string, unknown>) => Promise<{ id: string } | null>;
        updateSchedule: (id: string, updates: Record<string, unknown>) => Promise<unknown>;
        deleteSchedule: (id: string) => Promise<unknown>;
        getApprovedPlan: (scheduleId: string) => Promise<{ definition: unknown } | null>;
        attachPlanAutomation: (scheduleId: string, automationId: string) => Promise<unknown>;
    };
    getAutomation: (id: string) => Promise<{ userId?: string; definition?: unknown } | null>;
    createAutomation: (input: { userId: string; organizationId: string | null; title: string; definition: unknown; triggerType: string; coworkScheduleId: string }) => Promise<{ id: string }>;
    notify: (n: { userId: string; category: string; title: string; message: string; link: string }) => Promise<unknown>;
    /** The definition without what belongs to its old owner (a saved connection, pinned output, captured test data). */
    clean?: (definition: unknown) => unknown;
}

/** The export sanitiser's sweep of a definition (automation/portability.js buildExport). */
function exportClean(definition: unknown): unknown {
    const { buildExport } = nodeRequire('../automation/portability.js') as { buildExport: (a: unknown) => { envelope: { automation: { definition: unknown } } } };
    return buildExport({ definition }).envelope.automation.definition;
}

const defaults = (): HandOverDeps => {
    const users = () => nodeRequire('../stores/userStore.js') as { getUser: HandOverDeps['getUser']; getOrgMembersForDirectory: HandOverDeps['listMembers'] };
    const automations = () => nodeRequire('../stores/automationStore') as Pick<HandOverDeps, 'getAutomation' | 'createAutomation'>;
    return {
        getUser: (id) => users().getUser(id),
        listMembers: (orgId) => users().getOrgMembersForDirectory(orgId),
        store: nodeRequire('../stores/coworkStore.js') as HandOverDeps['store'],
        getAutomation: (id) => automations().getAutomation(id),
        createAutomation: (input) => automations().createAutomation(input),
        notify: (n) => (nodeRequire('../stores/notificationStore') as { createNotification: HandOverDeps['notify'] }).createNotification(n),
    };
};

const nameOf = (p: { displayName?: string | null; username?: string | null } | null): string => (p?.displayName || p?.username || 'A colleague').trim();

/** The colleagues this item can go to: the owner's organisation, without the owner. Id and name only. */
export async function colleaguesOf(item: Item, deps: HandOverDeps = defaults()): Promise<Array<{ id: string; name: string }>> {
    const owner = await deps.getUser(item.userId);
    if (!owner?.organizationId) return [];
    return (await deps.listMembers(owner.organizationId)).filter((m) => m.id !== item.userId).map((m) => ({ id: m.id, name: nameOf(m) }));
}

/** The plan the new owner gets to approve: the approved one, else the old owner's own draft; null without a plan. */
async function planOf(item: Item, deps: HandOverDeps): Promise<unknown> {
    const approved = await deps.store.getApprovedPlan(item.id);
    if (approved) return approved.definition;
    if (!item.planAutomationId) return null;
    const draft = await deps.getAutomation(item.planAutomationId);
    return draft && draft.userId === item.userId ? draft.definition ?? null : null;
}

/** That plan without what was its old owner's own. */
async function planToCopy(item: Item, deps: HandOverDeps): Promise<unknown> {
    const definition = await planOf(item, deps);
    return definition ? (deps.clean ?? exportClean)(definition) : null;
}

/** The colleague the item goes to: active, in the owner's organisation, not the owner. Refuses anyone else. */
async function receiverOf(item: Item, toUserId: string, deps: HandOverDeps): Promise<{ from: Person | null; to: Person }> {
    const [from, to] = await Promise.all([deps.getUser(item.userId), deps.getUser(toUserId)]);
    const sameOrg = !!from?.organizationId && from.organizationId === to?.organizationId;
    const active = !to?.status || to.status === 'active';
    if (!to || toUserId === item.userId || !sameOrg || !active) {
        throw new HttpError(404, 'cowork_hand_over_refused', 'That colleague is not in your organisation.');
    }
    return { from, to };
}

/** It starts on something of its owner's (a call, a row, a file, another task): that does not go along. */
export const dropsStart = (item: Pick<Item, 'triggerKind'>): boolean => !!item.triggerKind && item.triggerKind !== 'schedule';

/** Who it sends to, whether its owner sees each message first and how independent it is: the owner's choices go along. */
function choicesOf(item: Item) {
    const { sendsTo, askFirst } = item.setup ?? {};
    const chosen = { ...(sendsTo ? { sendsTo } : {}), ...(typeof askFirst === 'boolean' ? { askFirst } : {}) };
    return { state: null, json: Object.keys(chosen).length > 0 ? JSON.stringify(chosen) : null, independence: item.independence ?? null };
}

/** The new owner's item: the same brief and schedule, paused, with the plan in an automation of their own. */
async function newItemFor(item: Item, to: Person, definition: unknown, deps: HandOverDeps, now: Date = new Date()): Promise<string> {
    // Never due in the moment between its creation and its pause: a tick there would run it as the new owner.
    const notBefore = new Date(now.getTime() + DAY_MS).toISOString();
    const nextRunAt = typeof item.nextRunAt === 'string' && item.nextRunAt > notBefore ? item.nextRunAt : notBefore;
    const created = await deps.store.createSchedule({
        userId: to.id, title: item.title, prompt: item.prompt, repeatInterval: item.repeatInterval, nextRunAt,
        modelTier: item.modelTier, timezone: item.timezone, toolsEnabled: item.toolsEnabled, agentId: item.agentId,
        daysOfWeek: item.daysOfWeek, timeOfDay: item.timeOfDay, enabledApps: item.enabledApps, triggerKind: 'schedule',
        anchorDay: anchorOf(item), initialSetup: choicesOf(item),
    });
    if (!created) throw new Error('The new item could not be created.');
    try {
        // Paused until the new owner has looked at it.
        // A start on an event stays with the old owner's things, so the new owner chooses when it starts.
        await deps.store.updateSchedule(created.id, { isActive: false, inactiveReason: dropsStart(item) ? 'choose_time' : 'review', ...(item.monthlyBudget ? { monthlyBudget: item.monthlyBudget } : {}) });
        if (definition) {
            // The new item's steps: Cowork's, not among the new owner's automations, and deleted with the item.
            const automation = await deps.createAutomation({ userId: to.id, organizationId: to.organizationId ?? null, title: item.title || 'Cowork plan', definition, triggerType: 'manual', coworkScheduleId: created.id });
            await deps.store.attachPlanAutomation(created.id, automation.id);
        }
    } catch (e) {
        // Half a hand-over is none: the new item goes again, and the old one stays its owner's.
        await deps.store.deleteSchedule(created.id).catch((err: unknown) => fallback('usecases/coworkHandOver:undo', err, false));
        throw e;
    }
    return created.id;
}

/** Hand the item to `toUserId`. Answers the new item's id. */
export async function handOver({ item, toUserId }: { item: Item; toUserId: string }, deps: HandOverDeps = defaults()): Promise<{ itemId: string }> {
    if (item.triggerKind === 'app_event') throw new HttpError(409, 'cowork_hand_over_refused', 'An item that starts on a new mail is tied to your mailbox, so it cannot be handed over.');
    const { from, to } = await receiverOf(item, toUserId, deps);
    const definition = await planToCopy(item, deps);
    const itemId = await newItemFor(item, to, definition, deps);
    await deps.store.deleteSchedule(item.id);
    await deps.notify({
        userId: to.id, category: 'cowork', title: 'A cowork was handed to you',
        message: `${nameOf(from)} handed you "${item.title ?? ''}". It is paused until you look at it${definition ? ' and approve its plan' : ''}.${dropsStart(item) ? ' Choose when it starts: how it started was not handed over.' : ''}`,
        link: `/app/cowork/${itemId}`,
    }).catch(() => undefined);
    return { itemId };
}
