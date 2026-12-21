/**
 * Pure model behind AutomationsOverview — which rows show, in what order, in
 * which column. React-free so the views can be tested as data.
 *
 * The three vocabularies this leans on already exist elsewhere and are NOT
 * redefined here:
 *   - live / paused / draft   is `shared/statusOf.automation` (the Studio's
 *                             "is this thing on?" word, painted by the pill)
 *   - success / error / …     is `shared/statusTokens` (what the LAST RUN did)
 *   - the trigger kinds       are what AutomationRow already draws an icon for
 *
 * A row's "state" filter mixes the first two on purpose: someone opening an
 * overview asks "what is on, what is off, what is broken" — and broken is a
 * run outcome on an automation that is otherwise live.
 */
import { isNeverLive, isSharedWithMe } from './automationStatus';
import { nodeTypeLabel, stepFamily } from '@/components/automation/Builder/flow/nodeDefs';
import { describeCron } from '@/components/automation/Builder/flow/scheduleBuilderUtils';
import { APP_EVENT_TYPE_LABEL } from '@/components/automation/Builder/flow/triggerLabels';
import { folderPath } from '@/components/automation/folderTree';
import { STATUS_TOKENS, tokenFor } from '@/components/shared/statusTokens';
import { automation as lifecycleOf } from '@/components/shared/statusOf';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ProjectContextPillProject } from '@/components/chat/ProjectContextPill';
import type { AutomationDefinition, AutomationRecord, AutomationStep, DateLike, OverviewLane, RunIdSet } from './AutomationsOverview.types';
export type { AutomationDefinition, AutomationRecord, AutomationStep, OverviewLane, RunIdSet } from './AutomationsOverview.types';

export const VIEWS = Object.freeze(['list', 'cards', 'board']);
export const SORTS = Object.freeze(['updated', 'name', 'lastRun', 'nextRun', 'status']);
export const GROUPS = Object.freeze(['status', 'trigger', 'folder']);
const STATE_FILTERS = Object.freeze(['all', 'live', 'paused', 'draft', 'failing', 'running', 'waiting', 'pending']);
const STANDARD_LANES = ['schedule', 'manual', 'webhook', 'app_event'];
export const TRIGGER_KINDS = Object.freeze([...STANDARD_LANES, 'form', 'app_trigger', 'agent_call']);

const TRIGGER_LABEL: Readonly<Record<string, string>> = Object.freeze({
    schedule: 'Schedule',
    manual: 'Manual',
    webhook: 'Webhook',
    app_event: 'App event',
    form: 'Form submitted',
    app_trigger: 'App button',
    agent_call: 'Called by an agent',
    other: 'Other',
});

const STATUS_LABEL: Readonly<Record<string, string>> = Object.freeze({
    live: 'Live',
    paused: 'Paused',
    draft: 'Draft',
});

const TRIGGER_LABEL_KEY: Readonly<Record<string, string>> = Object.freeze({
    schedule: 'studio_misc.overview.trigger_schedule',
    manual: 'studio_misc.overview.trigger_manual',
    webhook: 'studio_misc.overview.trigger_webhook',
    app_event: 'studio_misc.overview.trigger_app_event',
    form: 'studio_misc.overview.trigger_form',
    app_trigger: 'studio_misc.overview.trigger_app_trigger',
    agent_call: 'studio_misc.overview.trigger_agent_call',
    other: 'studio_misc.overview.trigger_other',
});

const STATUS_LABEL_KEY: Readonly<Record<string, string>> = Object.freeze({
    live: 'studio_misc.overview.status_live',
    paused: 'studio_misc.overview.status_paused',
    draft: 'studio_misc.overview.status_draft',
});

/** The trigger kind's label; translated when a `t` is passed, English otherwise. */
export function triggerLabelOf(kind: string, t: TranslateFn | null | undefined) {
    const en = TRIGGER_LABEL[kind];
    return t && TRIGGER_LABEL_KEY[kind] ? t(TRIGGER_LABEL_KEY[kind], en) : en;
}

/** The lifecycle label; translated when a `t` is passed, English otherwise. */
export function statusLabelOf(status: string, t: TranslateFn | null | undefined) {
    const en = STATUS_LABEL[status];
    return t && STATUS_LABEL_KEY[status] ? t(STATUS_LABEL_KEY[status], en) : en;
}

/**
 * Older templates could save the default manual column on a draft even
 * with a different trigger in its definition. Once published, the columns
 * describe what runs, while the definition may already contain new edits.
 */
export function triggerOf(a: AutomationRecord | null | undefined) {
    const trigger = (a?.definition as AutomationDefinition | null | undefined)?.trigger;
    const draft = a && isNeverLive(a);
    const kind = (draft && trigger?.kind) || a?.triggerType || trigger?.kind || 'manual';
    const schedule = draft || !a?.triggerType ? trigger?.schedule : null;
    return {
        kind,
        appEvent: kind === 'app_event' && !a?.pendingChanges ? trigger?.appEvent ?? null : null,
        cron: schedule?.cron ?? a?.scheduleCron,
        tz: schedule?.tz ?? a?.scheduleTz,
    };
}

export function triggerKindOf(a: AutomationRecord | null | undefined) {
    const { kind } = triggerOf(a);
    return TRIGGER_KINDS.includes(kind) ? kind : 'other';
}

/** "meeting-notes" → "Meeting notes"; "meeting.processed" → "meeting processed". */
const words = (s: string) => String(s || '').replace(/[-_.]+/g, ' ').trim();

/** "New email (Gmail)" when the catalogue knows the event, else "Meeting notes: meeting processed". */
function appEventText(ev: { provider: string; event: string }, t?: TranslateFn | null) {
    const key = `${ev.provider}.${ev.event}`;
    const known = APP_EVENT_TYPE_LABEL[key];
    if (known) return t ? t(`automations.trigger_event.${key}`, known) : known;
    const provider = words(ev.provider);
    const event = t && ev.event ? t(`automations.source_event.${ev.event}`, words(ev.event)) : words(ev.event);
    if (!provider) return event;
    const fallback = provider.charAt(0).toUpperCase() + provider.slice(1);
    const name = t ? t(`automations.source_app.${ev.provider}`, fallback) : fallback;
    return event ? `${name}: ${event}` : name;
}

/** "Every day at 09:00 · Europe/Amsterdam", "New email (Gmail)", "Started by hand". */
export function triggerTextOf(a: AutomationRecord | null | undefined, t: TranslateFn | null | undefined) {
    const { kind, appEvent, cron, tz } = triggerOf(a);
    if (kind === 'schedule' && cron) return describeCron(cron, { t, tz });
    if (kind === 'app_event' && (appEvent?.provider || appEvent?.event)) return appEventText(appEvent, t);
    if (kind === 'manual') return t ? t('studio_misc.overview.trigger_by_hand', 'Started by hand') : 'Started by hand';
    if (kind === 'layer_input') return t ? t('studio_misc.overview.trigger_layer_input', 'Flowlet input') : 'Flowlet input';
    return triggerLabelOf(TRIGGER_KINDS.includes(kind) ? kind : 'other', t);
}

/** How many steps the definition holds; null when the row carries no definition. */
export function stepCountOf(a: AutomationRecord | null | undefined) {
    const steps = (a?.definition as AutomationDefinition | null | undefined)?.steps;
    return Array.isArray(steps) ? steps.length : null;
}

/** What a step is called: its own label, else its type's name. */
function stepNameOf(step: AutomationStep, t: TranslateFn | null) {
    return String(step.label || '').trim() || nodeTypeLabel(step.type, t) || step.type;
}

/** The steps drawn in the strip (and named in the summary): top level only, no notes or other non-step types. */
function visibleStepsOf(a: AutomationRecord | null | undefined) {
    const steps = (a?.definition as AutomationDefinition | null | undefined)?.steps;
    if (!Array.isArray(steps)) return [];
    return steps.filter(s => s && s.type && stepFamily(s.type) && stepFamily(s.type) !== 'trigger');
}

const STRIP_MAX_STEPS = 5;

/**
 * What the step strip draws: the trigger first, then the first STRIP_MAX_STEPS
 * top-level steps in order, and how many were left out. `empty` is a definition
 * that has no steps at all (the strip says so instead of drawing one chip).
 */
export function stripModelOf(a: unknown, t: TranslateFn | null, max: number = STRIP_MAX_STEPS) {
    const steps = visibleStepsOf(a as AutomationRecord | null);
    const kind = triggerKindOf(a as AutomationRecord | null);
    const trigger = {
        key: 'trigger', type: 'trigger', family: 'trigger', kind,
        provider: triggerOf(a as AutomationRecord | null).appEvent?.provider || null,
        label: triggerTextOf(a as AutomationRecord | null, t),
    };
    const chips = steps.slice(0, max).map((s, i) => ({
        key: s.id || `${i}`,
        type: s.type,
        family: stepFamily(s.type),
        icon: s.icon || null,
        app: s.appId || s.integrationId || s.app || null,
        action: s.tool || s.action || null,
        label: stepNameOf(s, t),
    }));
    return {
        chips: [trigger, ...chips],
        more: Math.max(0, steps.length - chips.length),
        empty: stepCountOf(a as AutomationRecord | null) === 0,
    };
}

/**
 * "New email (Gmail) → AI step → Datatable → +2 more": the one-line answer to
 * "what does this do", for rows without a description. At most three named steps.
 */
export function flowSummaryOf(a: unknown, t: TranslateFn | null, maxNamed: number = 3) {
    const trigger = triggerTextOf(a as AutomationRecord | null, t);
    if (stepCountOf(a as AutomationRecord | null) == null) return trigger;
    const names = stepSummaryOf(a as AutomationRecord | null, t, maxNamed);
    const empty = t ? t('studio_misc.overview.no_steps', 'No steps yet') : 'No steps yet';
    return `${trigger} → ${names || empty}`;
}

/** Card subtitles already give the trigger. Use step names for an otherwise blank description. */
export function stepSummaryOf(a: AutomationRecord | null, t: TranslateFn | null, maxNamed = 3) {
    const steps = visibleStepsOf(a);
    const parts = steps.slice(0, maxNamed).map(s => stepNameOf(s, t));
    const rest = steps.length - maxNamed;
    if (rest > 0) parts.push(t ? t('studio_misc.overview.more_steps', '+{n} more', { n: rest }) : `+${rest} more`);
    return parts.join(' → ');
}

/** The server spells a failed run both ways. */
/** The only draft activity the library requests is the last whole test.
 * Keep this separate from live fields, even in older cached rows. */
export function draftTestOf(a: AutomationRecord | null | undefined) {
    if (!a?.draftTest || a.myRole === 'run' || a.lastRunAt || !isNeverLive(a)) return null;
    return a.draftTest;
}

export function libraryStatusOf(a: AutomationRecord | null | undefined) {
    if (a?.myRole === 'run') return null;
    return draftTestOf(a)?.status || a?.lastStatus;
}

export function libraryRunTimeOf(a: AutomationRecord) {
    if (a.myRole === 'run') return null;
    return draftTestOf(a)?.startedAt || a.lastRunAt;
}

export function isFailing(a: AutomationRecord | null | undefined) {
    const status = libraryStatusOf(a);
    return status === 'error' || status === 'failed';
}

function isRunning(a: AutomationRecord | null | undefined, activeRunIds: RunIdSet | null | undefined) {
    return libraryStatusOf(a) === 'running' || !!activeRunIds?.has?.(a?.id);
}

function isWaiting(a: AutomationRecord | null | undefined) {
    const status = tokenFor(libraryStatusOf(a));
    return status === STATUS_TOKENS.awaiting_approval || status === STATUS_TOKENS.awaiting_form || status === STATUS_TOKENS.awaiting_time || status === STATUS_TOKENS.awaiting_callback;
}

function hasUnpublishedChanges(a: AutomationRecord | null) {
    return !!a && !isNeverLive(a) && Number(a.pendingChanges) > 0;
}

export function accessRows(rows: AutomationRecord[], access: string) {
    if (access === 'all') return rows;
    return rows.filter(row => isSharedWithMe(row) === (access === 'shared'));
}

function matchesState(a: AutomationRecord | null, state: string, activeRunIds: RunIdSet | null | undefined) {
    switch (state) {
        case 'all': return true;
        case 'pending': return hasUnpublishedChanges(a);
        case 'failing': return isFailing(a) && !isRunning(a, activeRunIds);
        case 'running': return isRunning(a, activeRunIds);
        case 'waiting': return isWaiting(a) && !isRunning(a, activeRunIds);
        default: return lifecycleOf(a) === state;
    }
}

/**
 * Count per state pill, over the rows the OTHER filters let through — so a
 * pill's number is what clicking it will show, not the whole library.
 */
export function countStates(rows: AutomationRecord[], activeRunIds: RunIdSet | null | undefined) {
    const counts = Object.fromEntries(STATE_FILTERS.map(s => [s, 0]));
    for (const a of rows) {
        counts.all += 1;
        counts[lifecycleOf(a)] += 1;
        for (const status of ['pending', 'failing', 'running', 'waiting']) {
            if (matchesState(a, status, activeRunIds)) counts[status] += 1;
        }
    }
    return counts;
}

export function countTriggers(rows: AutomationRecord[]) {
    const counts: Record<string, number> = { all: rows.length };
    for (const a of rows) {
        const k = triggerKindOf(a);
        counts[k] = (counts[k] || 0) + 1;
    }
    return counts;
}

/** The folder filter's word for "at the top level, outside every folder". */
export const NO_FOLDER = '__none';

/**
 * A folderId pointing at a folder this user cannot see — or one just deleted
 * elsewhere — counts as loose, the same rule FolderedAutomationList groups by and
 * the folder board lanes paint. Without `folders` every folderId is taken at
 * face value.
 */
function matchesFolder(a: AutomationRecord, folder: string, known: ReadonlySet<string> | null) {
    if (folder === 'all') return true;
    const fid = a.folderId && (!known || known.has(a.folderId)) ? a.folderId : null;
    return folder === NO_FOLDER ? fid === null : fid === folder;
}

export function filterRows(rows: AutomationRecord[], { state = 'all', trigger = 'all', folder = 'all', folders = null, activeRunIds = null }: { state?: string; trigger?: string; folder?: string; folders?: ProjectContextPillProject[] | null; activeRunIds?: RunIdSet | null } = {}) {
    const known = folder !== 'all' && folders ? new Set(folders.map(f => f.id)) : null;
    return rows.filter(a =>
        matchesState(a, state, activeRunIds)
        && (trigger === 'all' || triggerKindOf(a) === trigger)
        && matchesFolder(a, folder, known),
    );
}

/**
 * Count per folder pill, over the rows the OTHER filters let through — the
 * same contract as countStates/countTriggers. Every org folder gets an entry
 * (0 is a real count), so a folder nobody filed into yet stays discoverable.
 */
export function countFolders(rows: AutomationRecord[], folders: ProjectContextPillProject[] = []) {
    const counts: Record<string, number> = { all: rows.length, [NO_FOLDER]: 0 };
    for (const f of folders) counts[f.id] = 0;
    for (const a of rows) {
        const hit = a.folderId && Object.hasOwn(counts, a.folderId);
        if (hit && a.folderId) counts[a.folderId] += 1;
        else counts[NO_FOLDER] += 1;
    }
    return counts;
}

/** A folder's name in the filter: its path ("Finance / Invoices"), so two folders called "2026" can be told apart. */
export { folderPath as folderLabel };

const ts = (v: DateLike) => {
    if (!v) return null;
    const n = new Date(v).getTime();
    return Number.isNaN(n) ? null : n;
};
const byName = (a: AutomationRecord, b: AutomationRecord) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' });
// Keep missing dates at the bottom in both directions. Equal dates use the
// title as a stable tiebreaker, even when the incoming order changes on poll.
const dates = (get: (a: AutomationRecord) => DateLike, ascending: boolean) => (a: AutomationRecord, b: AutomationRecord) => {
    const x = ts(get(a)); const y = ts(get(b));
    if (x === y) return byName(a, b);
    if (x == null) return 1;
    if (y == null) return -1;
    return ascending ? x - y : y - x;
};
const STATUS_RANK: Record<string, number> = { live: 0, draft: 1, paused: 2 };

export function sortRows(rows: AutomationRecord[], sort: string = 'updated', reverse = false) {
    const out = rows.slice();
    switch (sort) {
        case 'name': out.sort(reverse ? (a, b) => byName(b, a) : byName); break;
        case 'lastRun': out.sort(dates(libraryRunTimeOf, reverse)); break;
        case 'nextRun': out.sort(dates(a => a.nextRunAt, !reverse)); break;
        case 'status':
            out.sort((a, b) => {
                // Failing automations float above the rest of their lane — they
                // are the reason someone sorts by status.
                const fa = isFailing(a) ? -1 : 0; const fb = isFailing(b) ? -1 : 0;
                if (fa !== fb) return reverse ? fb - fa : fa - fb;
                const d = STATUS_RANK[lifecycleOf(a)] - STATUS_RANK[lifecycleOf(b)];
                return d !== 0 ? (reverse ? -d : d) : byName(a, b);
            });
            break;
        case 'updated':
        default: out.sort(dates(a => a.updatedAt || a.createdAt, reverse)); break;
    }
    return out;
}

/**
 * The board's columns. Every column in the vocabulary is returned — an empty
 * "Paused" lane says something ("nothing is switched off"); a lane that only
 * appears once something lands in it does not. Folders are the exception:
 * the lanes are the org's folders plus "No folder", in the order given.
 */
export function groupRows(rows: AutomationRecord[], groupBy: string = 'status', { folders = [], t }: { folders?: ProjectContextPillProject[] | null; t?: TranslateFn | null } = {}) {
    if (groupBy === 'trigger') {
        const lanes: OverviewLane[] = [...TRIGGER_KINDS, 'other'].map(k => ({ id: k, label: triggerLabelOf(k, t), rows: [] }));
        const idx = new Map<string, OverviewLane>(lanes.map(l => [l.id, l]));
        for (const a of rows) idx.get(triggerKindOf(a))?.rows.push(a);
        // Specialised triggers only need a lane when they actually occur.
        return lanes.filter(l => STANDARD_LANES.includes(l.id) || l.rows.length > 0);
    }
    if (groupBy === 'folder') {
        const known = new Map<string, OverviewLane>((folders || []).map(f => [f.id, { id: f.id, label: folderPath(folders || [], f.id) || (t ? t('studio_misc.overview.untitled_folder', 'Untitled folder') : 'Untitled folder'), rows: [] }]));
        const loose: OverviewLane = { id: '__none', label: t ? t('studio_misc.overview.no_folder', 'No folder') : 'No folder', rows: [] };
        for (const a of rows) {
            const lane = a.folderId && known.get(a.folderId);
            (lane || loose).rows.push(a);
        }
        return [loose, ...known.values()];
    }
    const lanes: OverviewLane[] = ['live', 'paused', 'draft'].map(s => ({ id: s, label: statusLabelOf(s, t), rows: [] }));
    const idx = new Map<string, OverviewLane>(lanes.map(l => [l.id, l]));
    for (const a of rows) idx.get(lifecycleOf(a))?.rows.push(a);
    return lanes;
}
