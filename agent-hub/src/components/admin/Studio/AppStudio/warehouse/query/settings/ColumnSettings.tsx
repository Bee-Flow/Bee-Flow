/** The steps on the columns themselves: keep some, give some a new name, and the order of the preview. */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import Labeled from '../../Labeled';
import type { StepDraft } from '../stepModel';
import { ColumnChecks, ColumnSelect, ROW, type SettingsProps } from './parts';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

export function KeepSettings({ draft, onChange, columns, disabled }: SettingsProps<Extract<StepDraft, { kind: 'keep' }>>) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <ColumnChecks label={t('studio_query.keep.columns', 'Columns to keep')} value={draft.columns} columns={columns} disabled={disabled} onChange={(keys) => onChange({ ...draft, columns: keys })} />
            <p className={MUTED}>{t('studio_query.keep.hint', 'The other columns are left out from here on. A column nobody uses is not read at all.')}</p>
        </div>
    );
}

type RenameDraft = Extract<StepDraft, { kind: 'rename' }>;

export function RenameSettings({ draft, onChange, columns, disabled }: SettingsProps<RenameDraft>) {
    const { t } = useTranslation();
    const set = (i: number, patch: Partial<RenameDraft['items'][number]>) => onChange({ ...draft, items: draft.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    return (
        <div className="flex flex-col gap-2">
            {draft.items.map((item, i) => (
                <div key={i} className={ROW}>
                    <ColumnSelect label={t('studio_query.rename.from', 'Column')} value={item.from} columns={columns} disabled={disabled} onChange={(from) => set(i, { from })} />
                    <Labeled label={t('studio_query.rename.to', 'New name')}>
                        {(id) => <TextField id={id} value={item.to} disabled={disabled} onChange={(e) => set(i, { to: e.target.value })} />}
                    </Labeled>
                    {draft.items.length > 1 ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, items: draft.items.filter((_x, j) => j !== i) })}>{t('studio_query.rename.remove', 'Remove this column')}</Button> : null}
                </div>
            ))}
            <div><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, items: [...draft.items, { from: columns[0]?.key ?? '', to: '' }] })}>{t('studio_query.rename.another', 'Rename another column')}</Button></div>
        </div>
    );
}

type SortDraft = Extract<StepDraft, { kind: 'sort' }>;

export function SortSettings({ draft, onChange, columns, disabled }: SettingsProps<SortDraft>) {
    const { t } = useTranslation();
    const set = (i: number, patch: Partial<SortDraft['items'][number]>) => onChange({ ...draft, items: draft.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    return (
        <div className="flex flex-col gap-2">
            {draft.items.map((item, i) => (
                <div key={i} className={ROW}>
                    <ColumnSelect label={t('studio_query.sort.column', 'Sort by')} value={item.column} columns={columns} disabled={disabled} onChange={(column) => set(i, { column })} />
                    <Labeled label={t('studio_query.sort.direction', 'Order')}>
                        {(id) => (
                            <Select id={id} value={item.desc ? 'desc' : 'asc'} disabled={disabled} onChange={(e) => set(i, { desc: e.target.value === 'desc' })}>
                                <option value="asc">{t('studio_query.sort.asc', 'Lowest first')}</option>
                                <option value="desc">{t('studio_query.sort.desc', 'Highest first')}</option>
                            </Select>
                        )}
                    </Labeled>
                    {draft.items.length > 1 ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, items: draft.items.filter((_x, j) => j !== i) })}>{t('studio_query.sort.remove', 'Remove this column')}</Button> : null}
                </div>
            ))}
            <div><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, items: [...draft.items, { column: columns[0]?.key ?? '', desc: false }] })}>{t('studio_query.sort.another', 'Then by another column')}</Button></div>
            <p className={MUTED}>{t('studio_query.sort.hint', 'This is the order of the preview. The table itself has no order: a screen or a chart sorts it its own way.')}</p>
        </div>
    );
}
