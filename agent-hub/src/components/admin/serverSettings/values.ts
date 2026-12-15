import type { ServerSetting } from '@/api/queries/serverSettings';
import type { TranslateFn } from '@/hooks/useTranslation';

export type Unit = { id: string; factor: number };
const time: Unit[] = [
    { id: 'ms', factor: 1 }, { id: 'seconds', factor: 1000 },
    { id: 'minutes', factor: 60_000 }, { id: 'hours', factor: 3_600_000 },
    { id: 'days', factor: 86_400_000 },
];
const size: Unit[] = [
    { id: 'bytes', factor: 1 }, { id: 'kib', factor: 1024 }, { id: 'mib', factor: 1024 ** 2 }, { id: 'gib', factor: 1024 ** 3 },
];
const suffixes: Record<string, string> = {
    H: 'hours', SEC: 'seconds', SECONDS: 'seconds', MINUTES: 'minutes', HOURS: 'hours', DAYS: 'days',
    KB: 'kb', MB: 'mb', PCT: 'percent',
};

export function unitsFor(s: ServerSetting): Unit[] {
    if (s.name === 'STUDIO_WH_PARTS_ANALYZE_SHARE' || s.name === 'STUDIO_WH_PARTS_MAX_SHARE') return [{ id: 'percent', factor: 1 }];
    const suffix = s.name.split('_').at(-1) ?? '';
    if (suffix === 'MS') return time.filter(u => u.factor <= s.max);
    if (suffix === 'BYTES') return size.filter(u => u.factor <= s.max);
    return [{ id: suffixes[suffix] ?? '', factor: 1 }];
}

/** Pick a readable unit only if its value round-trips exactly in at most three decimal places. */
export function suitableUnit(s: ServerSetting, value: number): Unit {
    const units = unitsFor(s);
    return units.findLast(u => value >= u.factor && Number.isInteger(value * 1000 / u.factor)) ?? units[0];
}

export function inherited(s: ServerSetting) {
    return s.invalidEnvironment ? null : s.environment ?? s.defaultValue;
}

export function currentValue(s: ServerSetting) {
    return s.active ?? inherited(s);
}

export function formatValue(s: ServerSetting, value: number | null, t: TranslateFn, locale: string) {
    if (value === null) return t('server_settings.check_installation');
    if (s.kind === 'choice') {
        const option = s.options?.[value];
        return option ? t('server_settings.option.' + option, option) : t('server_settings.check_installation');
    }
    if (s.kind === 'switch') return t(value ? 'server_settings.on' : 'server_settings.off');
    if (value === 0 && s.zero) {
        const meaning = t('server_settings.zero.' + s.zero, '');
        if (meaning) return '0 (' + meaning + ')';
    }
    const unit = suitableUnit(s, value);
    const n = value / unit.factor;
    const number = n.toLocaleString(locale, { maximumSignificantDigits: 16 });
    if (!unit.id) return number;
    const suffix = n === 1 && ['days', 'hours', 'minutes', 'seconds', 'bytes'].includes(unit.id) ? '_one' : '';
    return number + ' ' + t('server_settings.unit.' + unit.id + suffix);
}

/** A converted input stays plain text, with no thousands separators or exponential notation. */
export function asInput(value: number, unit: Unit, locale: string) {
    const decimal = (1.1).toLocaleString(locale).includes(',') ? ',' : '.';
    return (value / unit.factor).toLocaleString('en', { useGrouping: false, maximumSignificantDigits: 17 }).replace('.', decimal);
}

/** Support both Dutch and English decimal separators. Never round a fractional count or coerce an empty field to zero. */
export function parseInput(text: string, unit: Unit, setting: ServerSetting): number | null {
    const input = text.trim().replace(',', '.');
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(input)) return null;
    const raw = Number(input) * unit.factor;
    // The converted size or duration has to fit a whole byte or millisecond.
    // Never round a positive input to zero. On many caps zero disables the limit.
    const value = unit.factor === 1 ? raw : Math.round(raw);
    if ((value === 0 && raw !== 0) || raw > setting.max || raw < setting.min) return null;
    if (!Number.isFinite(value) || value < setting.min || value > setting.max) return null;
    return setting.kind === 'decimal' || Number.isSafeInteger(value) ? value : null;
}

export function valueSource(s: ServerSetting, t: TranslateFn) {
    if (s.active !== null) return t('server_settings.source.dashboard');
    if (s.environment !== null || s.invalidEnvironment) return t('server_settings.source.installation');
    return t('server_settings.source.default');
}
