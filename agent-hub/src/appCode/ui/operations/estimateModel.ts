import type { Completion, OperationProps } from './shared';
import { numberOf } from './shared';

export interface EstimateValues {
    quantity: number | null;
    unitCost: number | null;
    hoursPerUnit?: number | null;
    hourlyRate?: number | null;
}
export interface EstimateLine extends EstimateValues {
    id: string;
    title: string;
    group?: string;
    subgroup?: string;
    unit?: string;
}
export type EstimateChange = EstimateValues & { id: string };
export interface EstimateSheetProps extends OperationProps {
    lines: readonly EstimateLine[];
    currency?: string;
    onChange?: (change: EstimateChange) => Completion;
    onOpen?: (id: string) => void;
}

export type Amount = number | null;
export interface Totals {
    material: Amount;
    hours: Amount;
    labour: Amount;
    total: Amount;
}

export function estimateFormat(locale: string, currency?: string) {
    const code = currency && /^[A-Za-z]{3}$/.test(currency) ? currency : 'EUR';
    const money = new Intl.NumberFormat(locale, { style: 'currency', currency: code });
    const digits = money.resolvedOptions().maximumFractionDigits ?? 2;
    const unitPrice = new Intl.NumberFormat(locale, { style: 'currency', currency: code, maximumFractionDigits: Math.max(6, digits) });
    const units = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
    return {
        digits,
        price: (n: Amount) => n === null ? '—' : unitPrice.format(n),
        money: (n: Amount) => n === null ? '—' : money.format(n / (10 ** digits)),
        units: (n: Amount) => n === null ? '—' : units.format(n),
    };
}

// Calculate each extended price in integer minor units, rounding a half up once per
// material or labour amount. Multiplying the floating point price first loses cents.
function product(digits: number, ...values: Amount[]): Amount {
    let coefficient = 1n;
    let scale = -digits;
    for (const value of values) {
        if (value === null || !Number.isFinite(value) || value < 0) return null;
        const [mantissa, exponent = '0'] = String(value).split('e');
        const [whole, fraction = ''] = mantissa.split('.');
        coefficient *= BigInt(whole + fraction);
        scale += fraction.length - Number(exponent);
    }
    const divisor = 10n ** BigInt(Math.max(0, scale));
    const numerator = coefficient * 10n ** BigInt(Math.max(0, -scale));
    const n = Number((numerator + divisor / 2n) / divisor);
    return Number.isSafeInteger(n) ? n : null;
}

function add(a: Amount, b: Amount) {
    return a === null || b === null || !Number.isSafeInteger(a + b) ? null : a + b;
}
function sumHours(a: Amount, b: Amount) {
    return a === null || b === null ? null : a + b;
}

export function lineTotals(item: EstimateValues, digits = 2): Totals {
    const { quantity, unitCost, hoursPerUnit, hourlyRate } = item;
    const material = product(digits, quantity, unitCost);
    // Material-only sheets omit both labour columns. A mapped but masked column
    // arrives as null, so it must also mask the computed subtotal.
    const simple = hoursPerUnit === undefined && hourlyRate === undefined;
    const time = simple ? 0 : (hoursPerUnit ?? null);
    const micros = product(6, quantity, time);
    const hours = micros === null ? null : micros / 1e6;
    const labour = simple ? 0 : product(digits, quantity, time, hourlyRate ?? null);
    return { material, hours, labour, total: add(material, labour) };
}

interface Group {
    title: string;
    key: string;
    level: number;
    totals: Totals;
    count: number;
    groups: Map<string, Group>;
    lines: { item: EstimateLine; totals: Totals }[];
}

function group(key: string, title: string, level: number): Group {
    const totals = { material: 0, labour: 0, hours: 0, total: 0 };
    return { key, title, level, totals, count: 0, groups: new Map(), lines: [] };
}

function rollup(parent: Group, value: Totals) {
    parent.count++;
    const sums = parent.totals;
    sums.material = add(sums.material, value.material);
    sums.labour = add(sums.labour, value.labour);
    sums.total = add(sums.total, value.total);
    sums.hours = sumHours(sums.hours, value.hours);
}

export function estimate(lines: readonly EstimateLine[], digits = 2) {
    const root = group('', '', 0);
    for (const item of lines) {
        const totals = lineTotals(item, digits);
        let parent = root;
        rollup(parent, totals);
        for (const name of [item.group, item.subgroup]) {
            if (!name) continue;
            const key = parent.key + JSON.stringify(name);
            const child: Group = parent.groups.get(name) || group(key, name, parent.level + 1);
            parent.groups.set(name, child);
            rollup(child, totals);
            parent = child;
        }
        parent.lines.push({ item, totals });
    }
    return root;
}

function decimal(locale: string) {
    return new Intl.NumberFormat(locale).formatToParts(0.5).find(p => p.type === 'decimal')?.value || '.';
}
export function editNumber(n: Amount, locale: string) {
    if (n === null) return '';
    return String(n).replace('.', decimal(locale));
}
export function parseNumber(text: string, locale: string) {
    const value = text.trim().replace(decimal(locale), '.');
    if (!/^(?:\d{1,12}(?:\.\d{0,6})?|\.\d{1,6})$/.test(value)) return null;
    return numberOf(value);
}
