import { humanizeFieldKey } from './displayHelpers';
import { waitUnitFor, WAIT_UNIT_FACTOR } from './waitDuration';
import type { NodeStep, TFn } from './nodes/nodeProps';

/** Pure callers can describe a draft without a mounted language provider. */
export const english: TFn = (_key, fallback, params) => fallback.replace(/\{(\w+)\}/g, (token, key) => String(params?.[key] ?? token));

function durationLabel(n: number, unit: string, t: TFn) {
    switch (unit) {
        case 'seconds': return n === 1 ? t('automation_canvas.second', '{n} second', { n }) : t('automation_canvas.seconds', '{n} seconds', { n });
        case 'minutes': return n === 1 ? t('automation_canvas.minute', '{n} minute', { n }) : t('automation_canvas.minutes', '{n} minutes', { n });
        case 'hours': return n === 1 ? t('automation_canvas.hour', '{n} hour', { n }) : t('automation_canvas.hours', '{n} hours', { n });
        default: return n === 1 ? t('automation_canvas.day', '{n} day', { n }) : t('automation_canvas.days', '{n} days', { n });
    }
}

export function formWaitDuration(seconds: number, t: TFn) {
    const unit = waitUnitFor(seconds, true);
    return durationLabel(seconds / WAIT_UNIT_FACTOR[unit], unit, t);
}

export function formWaitDefault(t: TFn) {
    return t('automations.trigger_editors.wait_default_hint', 'Usually 1 hour. After approval, the workspace can allow more time.');
}

export function waitSummary(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    if (step.waitMode === 'callback') {
        const name = t('automation_waits.callback', 'External callback');
        return step.callbackTimeoutSeconds ? `${name} · ${formWaitDuration(step.callbackTimeoutSeconds, t)}` : name;
    }
    if (step.waitMode === 'until') {
        const date = new Date(step.until || '');
        return Number.isNaN(date.valueOf()) ? { muted: t('automation_waits.choose', 'Choose a date and time') } : date.toLocaleString();
    }
    const s = Number(step.seconds);
    if (!Number.isFinite(s) || s <= 0) return { muted: t('automation_canvas.no_wait', 'no wait set') };
    const unit = waitUnitFor(s);
    return durationLabel(s / WAIT_UNIT_FACTOR[unit], unit, t);
}

export function approvalDeadline(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    return approvalDeadlineLabel(Number(step?.approval?.expiresInHours ?? step?.expiresInHours ?? 168), t);
}

export function approvalDeadlineLabel(h: number, t: TFn) {
    if (!Number.isFinite(h) || h <= 0) return t('automation_canvas.never', 'No deadline');
    return h % 24 ? durationLabel(h, 'hours', t) : durationLabel(h / 24, 'days', t);
}

const DATE_UNITS: Record<string, string> = { addDays: 'days', addHours: 'hours', addMinutes: 'minutes' };

function shiftDate(unit: string, amount: unknown, t: TFn) {
    const n = Number(amount);
    const translated = t(`automation_canvas.unit_${unit}`, unit);
    if (!Number.isFinite(n) || !n) return t('automation_canvas.date_change', 'Add or subtract {unit}', { unit: translated });
    const time = durationLabel(Math.abs(n), unit, t);
    return n < 0 ? t('automation_canvas.date_subtract', 'Subtract {time}', { time }) : t('automation_canvas.date_add', 'Add {time}', { time });
}

export function dateTimeSummary(step: NodeStep, { t = english }: { t?: TFn } = {}) {
    const op = step.op || 'now';
    if (Object.hasOwn(DATE_UNITS, op)) return shiftDate(DATE_UNITS[op], step.amount, t);
    switch (op) {
        case 'now': return t('automation_canvas.date_now', 'Today’s date and time');
        case 'parse': return t('automation_canvas.date_read', 'Read a date from text');
        case 'format': return step.format ? t('automation_canvas.date_format_as', 'Reformat as {format}', { format: step.format }) : t('automation_canvas.date_format', 'Reformat a date');
        case 'diff': {
            if (!step.unit) return t('automation_canvas.date_diff', 'Time between two dates');
            const unit = t(`automation_canvas.unit_${step.unit}`, step.unit);
            return t('automation_canvas.date_diff_unit', 'Time between two dates in {unit}', { unit });
        }
        case 'extract': {
            if (!step.part) return t('automation_canvas.date_part', 'Take part of a date');
            const part = t(`automation_canvas.part_${step.part}`, humanizeFieldKey(step.part).toLowerCase());
            return t('automation_canvas.date_extract', 'Take the {part}', { part });
        }
        default: return humanizeFieldKey(op);
    }
}
