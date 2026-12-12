/**
 * What the change route of a field (./fieldChangeRoute.mts) says to the person, as keys with values
 * (namespace studio_tests) so the wizard shows it in their language, with the English text for the
 * tools and the logs: the steps with their counts, and what the finish waits for. Fields are named
 * by their names, types by the word the tables panel uses. Pure.
 */

import { englishOf, msg } from './say.mts';
import type { Msg, MsgValue } from './say.mts';
import { typeValue } from './names.mts';
import type { Place } from './fieldChangePlaces.mts';

export type StepKey = 'add' | 'fill' | 'switch' | 'publish' | 'finish';
export type Step = { key: StepKey; text: string; msg: Msg };
export type Counts = { rows: number; values: number; fit: number; wontFit: number; places: number };

type CountKind = 'rows' | 'with_value' | 'fit' | 'misfit' | 'places';

/** "1 row" or "5 rows", and the other counts, singular or plural by the number. */
export function countValue(kind: CountKind, n: number): Msg {
    return msg(`studio_tests.fc_n_${kind}_${n === 1 ? 'one' : 'many'}`, { n });
}

export type StepsInput = {
    field: string; newField: string; newType: string; computed: boolean; counts: Counts;
    rules: { required: boolean; unique: boolean }; watchHours: number; keepDays: number;
};

const quoted = (name: string): string => `“${name}”`;

function rulesValue(input: StepsInput): MsgValue {
    const { required, unique } = input.rules;
    if (!required && !unique) return '';
    const which = required && unique ? 'both' : (required ? 'required' : 'unique');
    return msg(`studio_tests.fc_rules_${which}`, { newField: quoted(input.newField) });
}

/** How long the finish keeps the old field's values: some days (one day said as one), or until the app is removed. */
function finishKey(keepDays: number): string {
    if (keepDays <= 0) return 'studio_tests.fc_step_finish_kept';
    return keepDays === 1 ? 'studio_tests.fc_step_finish_one' : 'studio_tests.fc_step_finish';
}

function step(key: StepKey, m: Msg): Step {
    return { key, text: englishOf(m), msg: m };
}

/** The five steps of the route with their counts. */
export function stepsOf(input: StepsInput): Step[] {
    const field = quoted(input.field);
    const newField = quoted(input.newField);
    const c = input.counts;
    const fill = input.computed
        ? msg('studio_tests.fc_step_fill_computed')
        : msg(c.wontFit ? 'studio_tests.fc_step_fill_misfit' : 'studio_tests.fc_step_fill', {
            rows: countValue('rows', c.rows), withValue: countValue('with_value', c.values), fit: countValue('fit', c.fit), misfit: countValue('misfit', c.wontFit), field,
        });
    return [
        step('add', msg(input.computed ? 'studio_tests.fc_step_add_computed' : 'studio_tests.fc_step_add', { newField, type: typeValue(input.newType), field })),
        step('fill', fill),
        step('switch', msg('studio_tests.fc_step_switch', { newField, field, places: countValue('places', c.places) })),
        step('publish', publishMsg(input.watchHours)),
        step('finish', msg(finishKey(input.keepDays), { field, rules: rulesValue(input), days: input.keepDays })),
    ];
}

/**
 * The publication step: no watch, a watch of hours, or below one hour (a test stack's fraction of
 * STUDIO_APP_WATCH_HOURS) a watch of minutes, never "0.5 hours".
 */
function publishMsg(hours: number): Msg {
    if (hours <= 0) return msg('studio_tests.fc_step_publish', { hours });
    if (hours < 1) return msg('studio_tests.fc_step_publish_watch_minutes', { minutes: Math.max(1, Math.round(hours * 60)) });
    return msg('studio_tests.fc_step_publish_watch', { hours });
}

/** The watch as the finish reads it (stores/studioApp/goLiveWatch.mts WatchRow). */
export type WatchView = { status: string; version: number | null; startedAt: string; endsAt?: string | null } | null;

/**
 * What the finish waits for, first thing first; null when it may go on.
 *   publish  the live version still reads the old field
 *   places   places that still read the old field after the switch (code, tests, anything left)
 *   watch    the watch of the publication that holds the switch runs, until about `until`
 *   alerted  that watch found something worse: fix it and publish again
 * There is no watch to wait for when the switch changed no draft (`switchedVersion` 0: nothing has
 * to be published), when the live version does not hold the switch but reads the old field no more,
 * or when no watch of the live version started (a version published over itself starts none).
 */
export type FinishWait = { kind: 'publish' | 'places' | 'watch' | 'alerted'; msg: Msg; text: string; until?: string | null; places?: Place[] };

export type WaitInput = {
    field: string; liveReadsOld: boolean; published: boolean; publishedVersion: number | null;
    unmoved: Place[]; watchHours: number; watch: WatchView; switchedAt: string | null;
    /** The draft version the switch wrote; 0 or null: it changed no draft. */
    switchedVersion?: number | null;
};

/** A pass of the watch job runs every five minutes (jobs/studioAppGoLiveWatch.mts): green comes at most that much after the end. */
const PASS_MS = 5 * 60 * 1000;

function wait(kind: FinishWait['kind'], m: Msg, extra: Partial<FinishWait> = {}): FinishWait {
    return { kind, msg: m, text: englishOf(m), ...extra };
}

function watchWait(input: WaitInput): FinishWait | null {
    const w = input.watch;
    const after = !!w && !!input.switchedAt && Date.parse(w.startedAt) >= Date.parse(input.switchedAt);
    if (!w || !after || w.version !== input.publishedVersion || w.status === 'superseded') return null;
    if (w.status === 'alerted') return wait('alerted', msg('studio_tests.fc_wait_alerted'));
    if (w.status === 'green') return null;
    const end = w.endsAt ? Date.parse(w.endsAt) : NaN;
    const until = Number.isFinite(end) ? new Date(end + PASS_MS).toISOString() : null;
    return wait('watch', msg('studio_tests.fc_wait_watch', { time: until ?? '' }), { until });
}

/** See FinishWait. */
export function finishWaitOf(input: WaitInput): FinishWait | null {
    if (input.published && input.liveReadsOld) return wait('publish', msg('studio_tests.fc_wait_publish', { field: quoted(input.field) }));
    if (input.unmoved.length) {
        return wait('places', msg('studio_tests.fc_wait_places', { places: input.unmoved.map((p) => p.name) }), { places: input.unmoved });
    }
    if (!input.published || input.watchHours <= 0 || !input.switchedVersion) return null;
    if ((input.publishedVersion ?? 0) < input.switchedVersion) return null;
    return watchWait(input);
}
