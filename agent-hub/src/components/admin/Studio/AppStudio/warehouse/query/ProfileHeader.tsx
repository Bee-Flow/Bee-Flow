/**
 * The head of one column of the preview grid: its name, its type, how full it is and how many
 * different values it holds, and, for a person column, its kind. Shared by the source wizard and
 * panel, and later by the model table and the query editor.
 */
import useTranslation from '@/hooks/useTranslation';
import type { ReactNode } from 'react';
import { Tag } from '@/ui/Tag';
import { personalKindText, typeText } from '../sourcesModel';

export interface ColumnProfile {
    key: string;
    type?: string;
    /** Rows that hold a value, of `rows`. */
    filled?: number;
    distinct?: number;
    rows?: number;
    /** A person column: its kind (name, email, …; "unchecked" when the scan could not check it). */
    personal?: string;
    keyCandidate?: boolean;
    cursorCandidate?: boolean;
    /** Text columns: rows that hold no text at all. */
    empty?: number | null;
    /** The smallest and the largest value, as text. */
    min?: string | null;
    max?: string | null;
    /** The most frequent values with how often each occurs (the owner's editor only). */
    top?: Array<{ value: string; count: number }>;
}

/** Digits only, compared one by one: the text comes from the data, so no pattern is run over it. */
const isDigits = (s: string | undefined): boolean => !!s && [...s].every((c) => c >= '0' && c <= '9');
/** "12", "-12" or "12.50": a plain number written as text. */
function isPlainNumber(value: string): boolean {
    const [whole, frac, ...rest] = (value.startsWith('-') ? value.slice(1) : value).split('.');
    return rest.length === 0 && isDigits(whole) && (frac === undefined || isDigits(frac));
}

/** A number sent as text ("99.9500000000000000"): trailing zeros dropped, shown in the reader's format; any other text as it is. */
export function extremeText(value: string, locale: string): string {
    if (!isPlainNumber(value)) return value;
    const trimmed = value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    if (trimmed.replace(/\D/g, '').length > 15) return trimmed;
    const decimals = trimmed.includes('.') ? trimmed.split('.')[1].length : 0;
    return new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(Number(trimmed));
}

function filledPercent(p: ColumnProfile): number | null {
    if (p.filled === undefined || !p.rows) return null;
    return Math.round((p.filled / p.rows) * 100);
}

function Extremes({ profile, t, locale }: { profile: ColumnProfile; t: ReturnType<typeof useTranslation>['t']; locale: string }) {
    const top = profile.top ?? [];
    return (
        <>
            {profile.min != null && profile.max != null ? <span className="truncate text-[10px] font-normal text-[var(--text-secondary)]">{t('studio_query.profile.range', '{min} to {max}', { min: extremeText(profile.min, locale), max: extremeText(profile.max, locale) })}</span> : null}
            {top.length ? (
                <details className="text-[10px] font-normal text-[var(--text-secondary)]">
                    <summary className="cursor-pointer">{t('studio_query.profile.top', 'Most frequent')}</summary>
                    <ul>{top.map((v) => <li key={v.value} className="truncate">{t('studio_query.profile.top_value', '{value} ({count})', { value: v.value === '' ? t('studio_query.profile.blank', '(blank)') : v.value, count: v.count })}</li>)}</ul>
                </details>
            ) : null}
        </>
    );
}

/** `onOpen`: the column's name is a button that opens its panel. */
export default function ProfileHeader({ profile, onOpen, menu }: { profile: ColumnProfile; onOpen?: () => void; menu?: ReactNode }) {
    const { t, resolvedLocale } = useTranslation();
    const pct = filledPercent(profile);
    const format = (n: number) => new Intl.NumberFormat(resolvedLocale).format(n);
    const facts = [
        profile.type ? typeText(profile.type, t) : null,
        pct !== null ? t('studio_warehouse.grid.filled', '{n}% filled', { n: format(pct) }) : null,
        profile.empty ? t('studio_query.profile.empty', '{n} empty', { n: format(profile.empty) }) : null,
        profile.distinct !== undefined ? t('studio_warehouse.grid.distinct', '{n} different', { n: format(profile.distinct) }) : null,
    ].filter(Boolean).join(' · ');
    return (
        <div className="studio-column-head flex min-w-[8rem] flex-col gap-1 text-left">
            {onOpen ? (
                <div className="flex items-center justify-between gap-1">
                    <button type="button" title={profile.key} className="truncate text-left text-[var(--text-primary)] underline decoration-dotted underline-offset-2" onClick={onOpen}>{profile.key}</button>
                    {menu}
                </div>
            ) : <span title={profile.key} className="truncate text-xs font-medium text-[var(--text-primary)]">{profile.key}</span>}
            {facts ? <span className="text-[10px] font-normal text-[var(--text-secondary)]">{facts}</span> : null}
            {pct !== null ? <progress max={100} value={pct} aria-label={t('studio_workspace.filled', 'Filled values in {key}', { key: profile.key })} /> : null}
            <Extremes profile={profile} t={t} locale={resolvedLocale} />
            <span className="flex flex-wrap gap-1">
                {profile.personal ? <Tag label={t('studio_warehouse.grid.personal', 'Personal: {kind}', { kind: personalKindText(profile.personal, t) })} /> : null}
                {profile.keyCandidate ? <Tag label={t('studio_warehouse.grid.key_candidate', 'Could identify a row')} /> : null}
                {profile.cursorCandidate ? <Tag label={t('studio_warehouse.grid.cursor_candidate', 'Could be the change column')} /> : null}
            </span>
        </div>
    );
}
