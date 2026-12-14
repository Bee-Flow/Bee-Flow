/**
 * The `measureThreshold` trigger: run an action when a measure crosses a limit.
 *
 *   { id, kind: 'measureThreshold', actionId, measure, op, value, schedule: { cron, tz } | { everyMinutes } }
 *
 * `measure` is the key of a measure of the data model, `op` one of gt, gte, lt, lte, `value` the limit.
 * On its schedule (the same words as the `schedule` trigger, and the same shortest interval:
 * STUDIO_APP_TRIGGER_MIN_INTERVAL_SECONDS) the server reads the measure AS THE OWNER and compares it.
 * It fires when the limit is CROSSED: the first reading that meets it after a reading that did not.
 * While the value stays beyond the limit it fires no more; it fires again after the value has come
 * back. One crossing, one run, however long it lasts. The state of the last reading is kept with the
 * threshold it was held against: a new measure, operator or limit starts from "within the limit",
 * and the state goes when the published app no longer arms the trigger (triggerSync.mts).
 *
 * What the action is handed (`trigger.measureThreshold`): the measure's key and name, the operator and
 * the limit. Never the value the owner read: the action delivers it with `send_view` (content
 * "threshold"), which reads the measure for each recipient under their own access and mails only the
 * measure's name and that person's value, to the people who may see the measure at all.
 *
 * It needs the switch of report delivery (STUDIO_REPORT_DELIVERY_ENABLED); with it off the schedule
 * keeps its time and nothing is read. The owner who left the app, or an app that changed hands, stops
 * it like every trigger (unattendedIdentity.mts): the new owner publishes to arm it again.
 *
 * HOOK FOR "AFTER A REFRESH": `evaluateThreshold` is the whole decision and takes the armed trigger
 * and the run's input; a kind that fires when new data arrived calls it from its own fire.
 */

import { createRequire } from 'node:module';
import type { Finding, KindValidateCtx, Obj, Push, TriggerKind, GateInput, GateAnswer } from '../triggerKinds.mts';
import { readSchedule } from './schedule.mts';
import { thresholdKey } from '../../../stores/studioReportState.mts';

const nodeRequire = createRequire(import.meta.url);

export const OPERATORS = Object.freeze(['gt', 'gte', 'lt', 'lte'] as const);
type Operator = typeof OPERATORS[number];
const OP_WORDS: Record<Operator, string> = { gt: 'above', gte: 'at or above', lt: 'below', lte: 'at or below' };
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_MEASURE_KEY = 80;

export type Threshold = { measure: string; op: Operator; value: number };

/** The threshold of a trigger as written, or why it is none. */
export function readThreshold(raw: Obj): { ok: true; threshold: Threshold } | { ok: false; problem: string; field: 'measure' | 'op' | 'value' } {
    if (typeof raw.measure !== 'string' || !raw.measure.trim() || raw.measure.length > MAX_MEASURE_KEY) return { ok: false, field: 'measure', problem: `measure is the key of a measure of the data model, at most ${MAX_MEASURE_KEY} characters` };
    if (!(OPERATORS as readonly unknown[]).includes(raw.op)) return { ok: false, field: 'op', problem: `op is one of ${OPERATORS.join(', ')}` };
    if (typeof raw.value !== 'number' || !Number.isFinite(raw.value)) return { ok: false, field: 'value', problem: 'value is a number: the limit' };
    return { ok: true, threshold: { measure: raw.measure.trim(), op: raw.op as Operator, value: raw.value } };
}

/** Whether `value` is beyond the limit. A measure without a value (no rows) is never beyond it. */
export function isCrossed(value: unknown, op: Operator, limit: number): boolean {
    if (value === null || value === undefined || value === '') return false;
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return false;
    return op === 'gt' ? n > limit : op === 'gte' ? n >= limit : op === 'lt' ? n < limit : n <= limit;
}

function canon(raw: Obj, at: string, push: Push): Obj | null {
    const threshold = readThreshold(raw);
    if (!threshold.ok) { push('triggers.threshold_invalid', at, `${threshold.problem} — the trigger was removed.`); return null; }
    const schedule = readSchedule(raw.schedule);
    if (!schedule.ok) { push('triggers.threshold_invalid', `${at}.schedule`, `${schedule.problem} — the trigger was removed.`); return null; }
    return { ...threshold.threshold, schedule: schedule.schedule };
}

/** The sentence a person reads for each problem, as a key of the dictionary: no key, id or field name in it. */
const SAY = 'studio_apps_schedule.finding.threshold_';

function validate(trigger: Obj, at: string, ctx: KindValidateCtx): void {
    const problems: Array<[string, string, string]> = [];
    const threshold = readThreshold(trigger);
    if (!threshold.ok) problems.push([at, threshold.problem, `${SAY}${threshold.field}`]);
    const schedule = readSchedule(trigger.schedule);
    if (!schedule.ok) problems.push([`${at}.schedule`, schedule.problem, `${SAY}schedule`]);
    if (threshold.ok && ctx.dataModel !== undefined) {
        const { measuresOf } = nodeRequire('../../../core/dataEngine/measures/measureCalc.mts') as { measuresOf: (m: unknown) => Obj[] };
        if (!measuresOf(ctx.dataModel).some((m) => m.key === threshold.threshold.measure)) problems.push([`${at}.measure`, `the data model has no measure "${threshold.threshold.measure}"`, `${SAY}measure_gone`]);
    }
    for (const [path, message, key] of problems) {
        const finding: Finding = {
            code: 'triggers.threshold_invalid', severity: 'error', path, message: `Threshold trigger: ${message}.`,
            hint: 'Write { measure: "revenue", op: "gt", value: 100000, schedule: { cron: "0 8 * * *", tz: "Europe/Amsterdam" } }.',
            msg: { key },
        };
        ctx.pushE(finding);
    }
}

function nextFireAt(config: Obj, afterMs: number): number | null {
    const read = readSchedule(config.schedule);
    if (!read.ok) return null;
    if ('everyMinutes' in read.schedule) return afterMs + read.schedule.everyMinutes * 60_000;
    const { nextRunAt } = nodeRequire('../../../core/scheduling/cron') as { nextRunAt: (cron: string, tz: string, fromTs: number) => string | null };
    const iso = nextRunAt(read.schedule.cron, read.schedule.tz, afterMs);
    return iso ? Date.parse(iso) : null;
}

// ── The decision ─────────────────────────────────────────────────────────

export type ThresholdDeps = {
    switchOff: (orgId: string | null) => Promise<string | null>;
    /** The measure's value for the owner, and its name. Throws when the read is refused. */
    read: (input: GateInput['input'], measure: string) => Promise<{ value: unknown; name: string }>;
    /** The state the last reading left (stores/studioReportState.mts thresholdKey), or nothing. */
    readState: (appId: string, triggerId: string) => Promise<unknown>;
    writeState: (appId: string, triggerId: string, state: ThresholdState) => Promise<void>;
    audit: (appId: string, ownerId: string, details: Obj) => Promise<void>;
};

/** What a reading leaves: whether it met the limit, and the threshold it was held against. */
export type ThresholdState = Threshold & { met: boolean };

/**
 * Whether the last reading met THIS threshold: a state left under another measure, operator or limit
 * counts as not met, so a threshold the owner changed starts again from "within the limit".
 */
function wasMet(stored: unknown, threshold: Threshold): boolean {
    return isObject(stored) && stored.met === true && stored.measure === threshold.measure && stored.op === threshold.op && stored.value === threshold.value;
}

const sameState = (stored: unknown, state: ThresholdState): boolean => isObject(stored) && stored.met === state.met && stored.measure === state.measure && stored.op === state.op && stored.value === state.value;

export function realThresholdDeps(): ThresholdDeps {
    const config = () => nodeRequire('../../../stores/configStore') as { getConfig: (k: string) => Promise<unknown>; setConfig: (k: string, v: unknown) => Promise<void> };
    return {
        switchOff: async (orgId) => (await nodeRequire('../../reports/reportSwitch.mts') as typeof import('../../reports/reportSwitch.mts')).reportDeliveryOffSentence(orgId),
        read: async (input, measure) => {
            const { runMeasureRead } = nodeRequire('../../measureRead.mts') as typeof import('../../measureRead.mts');
            const { measuresOf } = nodeRequire('../../../core/dataEngine/measures/measureCalc.mts') as { measuresOf: (m: unknown) => Obj[] };
            const app = input.app as { id: string; userId: string; organizationId?: string | null };
            const answer = await runMeasureRead({ model: input.model, role: 'owner', viewer: { ...input.viewer, role: 'owner' }, app, ownerScope: app.userId }, { kind: 'measures', measures: [measure] });
            const col = answer.columns.find((c) => c.kind === 'measure');
            const m = measuresOf(input.model).find((x) => x.key === measure);
            return { value: col ? answer.rows[0]?.[col.key] : null, name: typeof m?.name === 'string' && m.name ? m.name : measure };
        },
        readState: (appId, triggerId) => config().getConfig(thresholdKey(appId, triggerId)),
        writeState: (appId, triggerId, state) => config().setConfig(thresholdKey(appId, triggerId), state),
        audit: async (appId, ownerId, details) => {
            const { recordReportEvent, REPORT_AUDIT } = nodeRequire('../../reports/reportAudit.mts') as typeof import('../../reports/reportAudit.mts');
            await recordReportEvent(REPORT_AUDIT.THRESHOLD_CROSSED, { id: appId, userId: ownerId }, ownerId, details);
        },
    };
}

/**
 * Decide one evaluation of an armed trigger: read, compare with the last reading, fire on a crossing.
 * The reading is remembered only when the run actually starts (`settle`), so a fire that a limit held
 * back is tried again at the next time instead of being lost.
 */
export async function evaluateThreshold(arm: GateInput['arm'], input: GateInput['input'], deps: ThresholdDeps = realThresholdDeps()): Promise<GateAnswer> {
    const off = await deps.switchOff((input.app as { organizationId?: string | null }).organizationId ?? null);
    if (off) return { fire: false, status: 'refused', note: off };
    const read = readThreshold(arm.config);
    if (!read.ok) return { fire: false, status: 'refused', note: 'The threshold of this trigger could not be read.' };
    const { measure, op, value: limit } = read.threshold;
    let seen: { value: unknown; name: string };
    try {
        seen = await deps.read(input, measure);
    } catch {
        return { fire: false, status: 'skipped', note: 'The measure of this threshold could not be read just now.' };
    }
    const met = isCrossed(seen.value, op, limit);
    const stored = await deps.readState(arm.appId, arm.triggerId);
    const was = wasMet(stored, read.threshold);
    if (!met || was) {
        // Beyond the limit already (it fired on the way in) or not beyond it: nothing starts; remember the state at once.
        const now: ThresholdState = { ...read.threshold, met };
        if (!sameState(stored, now)) await deps.writeState(arm.appId, arm.triggerId, now);
        return { fire: false, status: 'unchanged', note: met ? 'The value is still beyond the limit; it fired when it crossed.' : 'The value is within the limit.' };
    }
    return {
        fire: true,
        scope: { trigger: { kind: 'measureThreshold', measureThreshold: { measure, name: seen.name, op, limit } } },
        settle: async (started) => {
            if (!started) return;
            await deps.writeState(arm.appId, arm.triggerId, { ...read.threshold, met: true });
            await deps.audit(arm.appId, (input.app as { userId: string }).userId, { measure, op, trigger: arm.triggerId });
        },
    };
}

const thresholdKind: TriggerKind = {
    kind: 'measureThreshold',
    since: 5,
    // In a test (the app's test twin) a trigger of this kind is counted as fired, never delivered, and no measure is read.
    test: 'capture',
    fields: ['measure', 'op', 'value', 'schedule'],
    canon,
    validate,
    config: (trigger) => ({ measure: trigger.measure, op: trigger.op, value: trigger.value, schedule: trigger.schedule }),
    nextFireAt,
    gate: (arm, input) => evaluateThreshold(arm, input),
    refusedKinds: [],
    shape: '{ id, kind: "measureThreshold", actionId, measure, op: "gt"|"gte"|"lt"|"lte", value: number, schedule: { cron, tz } | { everyMinutes }, enabled? }',
    description: 'measureThreshold runs the action once when a measure crosses a limit: on its schedule (the same cron or everyMinutes as a schedule trigger) the server reads `measure` (a key of the data model) as the owner and compares it with `value` using `op` '
        + `(${OPERATORS.map((o) => `${o} = ${OP_WORDS[o]}`).join(', ')}). It fires when the value comes beyond the limit after a reading that was not, and again only after the value has come back. `
        + 'The action reads trigger.measureThreshold.measure, .name, .op and .limit, never the value. To tell people, use a send_view step with content "threshold": it mails each recipient only the measure\'s name and the value that person may see, and nobody who may not see the measure. '
        + 'Needs the switch for report delivery (STUDIO_REPORT_DELIVERY_ENABLED).',
};

export default thresholdKind;
