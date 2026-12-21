// "Remember answers in a table" — the visible half of reusing an answer, a
// separate tick from AskOnceRow and offered on the http_request editor.
import type React from 'react';
import { useMemo } from 'react';
import { inputClass } from '../formPrimitives';
import { useTranslation } from '@/hooks/useTranslation';

export interface CacheTable {
    id: string;
    name?: string;
    scope?: string;
    managedKind?: string;
    canWrite?: boolean;
}

interface CacheInto {
    datatableId?: string;
    maxAgeDays?: number;
}

interface CacheDraft {
    cacheInto?: CacheInto | null;
    [key: string]: unknown;
}

interface CacheIntoRowProps {
    draft: CacheDraft;
    set: (key: string, value: unknown) => void;
    catalog?: { datatables?: CacheTable[] } | null;
    disabled?: boolean;
    disabledReason?: string | null;
}

/** Who else can read a table, in the words the datatables list uses. */
const TABLE_AUDIENCE: Record<string, string> = {
    personal: 'only you',
    org: 'everyone in the organisation',
    groups: 'the groups it is shared with',
};

/**
 * "Remember answers in a table" — the VISIBLE half of reusing an answer.
 *
 * A separate tick from AskOnceRow, not a nested one, because they are separate
 * promises: askOnce reuses an answer inside a run (and, ticked further, out of
 * an encrypted store nobody can read); this one writes the answer into a table
 * the author can open, correct, export and read from another automation. Either
 * can be on alone.
 *
 * THE HELP TEXT IS THE FEATURE. The difference between the two tiers is not
 * discoverable from the behaviour — both make the second call disappear — and
 * the only visible difference is the one that matters: these rows are plain
 * text that colleagues with access to the table can read and export. The
 * audience is on every option for the same reason.
 *
 * The picker offers ONLY tables provisioned for this (`managedKind`
 * 'http_cache'). Their columns are fixed and the runner writes them by name, so
 * pointing this at an ordinary table would fail once, at run time, at 3am.
 */
function CacheIntoRow({ draft, set, catalog = null, disabled = false, disabledReason = null }: CacheIntoRowProps) {
    const { t } = useTranslation();
    const tables = useMemo(() => (catalog?.datatables || [])
        .filter((t: CacheTable) => t && t.managedKind === 'http_cache' && t.canWrite !== false), [catalog]);
    const current = (draft.cacheInto && typeof draft.cacheInto === 'object') ? draft.cacheInto : null;
    const on = !!(current && current.datatableId);
    // A tick with nowhere to put the answers would be a setting that reads as
    // configured and does nothing — the exact failure the validator warns about.
    const noTables = tables.length === 0;
    // A saved setting can still be removed when reuse becomes unavailable.
    const blocked = !on && (disabled || noTables);
    const reason = disabled
        ? disabledReason
        : (noTables ? 'Make an answers table first — Studio → Datatables → New table → “Web service answers”.' : null);

    const days = Number.isFinite(Number(current?.maxAgeDays)) ? Number((current as CacheInto).maxAgeDays) : 30;
    const setTable = (datatableId: string) => set('cacheInto', datatableId ? { datatableId, maxAgeDays: days } : undefined);
    const setDays = (value: string) => {
        const n = Math.round(Number(value));
        if (!current?.datatableId) return;
        set('cacheInto', { datatableId: current.datatableId, ...(Number.isFinite(n) ? { maxAgeDays: n } : {}) });
    };

    return (
        <div className="pt-2 space-y-1.5">
            <label className={`flex items-start gap-2 text-xs ${blocked ? 'opacity-60' : ''}`}>
                <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={on}
                    disabled={blocked}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTable(e.target.checked ? (tables[0]?.id || '') : '')}
                />
                <span>
                    <span className="font-medium">{t('automations.cache_into_row.remember_answers_in_a_table', 'Remember answers in a table')}</span>
                    <span className="block text-slate-500 dark:text-slate-400">
                        {reason || 'Each answer is written to a table as an ordinary row, so a later run — days or weeks on — uses it instead of asking again. You can open the table, check the answers, correct them and export them.'}
                    </span>
                </span>
            </label>

            {on && !disabled && (
                <div className="pl-5 space-y-2">
                    <label className="block text-xs">
                        <span className="block text-slate-500 dark:text-slate-400 mb-1">{t('automations.cache_into_row.which_table', 'Which table')}</span>
                        <select
                            value={current.datatableId}
                            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setTable(e.target.value)}
                            className={inputClass()}
                        >
                            {/* A table the step names but this account can no
                                longer see must not vanish from the control:
                                silently re-pointing it at another table is
                                worse than showing that it is gone. */}
                            {!tables.some((t: CacheTable) => t.id === current.datatableId) && (
                                <option value={current.datatableId}>
                                    {t('automations.cache_into_row.a_table_you_can_no_longer', '(a table you can no longer reach)')}
                                </option>
                            )}
                            {tables.map((tb: CacheTable) => (
                                <option key={tb.id} value={tb.id}>
                                    {tb.name} {t('automations.cache_into_row.readable_by', '— readable by')} {TABLE_AUDIENCE[tb.scope as string] || t('automations.cache_into_row.everyone_with_access', 'everyone with access')}
                                </option>
                            ))}
                        </select>
                    </label>

                    <label className="block text-xs">
                        <span className="block text-slate-500 dark:text-slate-400 mb-1">{t('automations.cache_into_row.reuse_an_answer_for', 'Reuse an answer for')}</span>
                        <span className="flex items-center gap-2">
                            <input
                                type="number"
                                min={1}
                                max={3650}
                                value={days}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDays(e.target.value)}
                                className={`${inputClass()} w-24`}
                            />
                            <span className="text-slate-500 dark:text-slate-400">{t('automations.cache_into_row.days', 'days')}</span>
                        </span>
                    </label>

                    <div className="text-xs text-slate-500 dark:text-slate-400">
                        {/* The one thing nobody would guess, said where the
                            decision is made rather than buried in a doc: unlike
                            the encrypted store above, these rows are plain text
                            in a table other people can open. */}
                        {t('automations.cache_into_row.answers_land_as_ordinary_rows_everyone', 'Answers land as ordinary rows: everyone with access to that table can read and export them. Old rows are removed by the retention window set on the table itself.')}
                    </div>
                </div>
            )}
        </div>
    );
}

export { CacheIntoRow };
