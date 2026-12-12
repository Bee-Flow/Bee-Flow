/** Add one or more columns, each from a formula over the columns of the step before. */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import Labeled from '../../Labeled';
import { columnNameOf } from '../../models/modelTablesModel';
import type { StepDraft } from '../stepModel';
import { ROW, type SettingsProps } from './parts';

type Draft = Extract<StepDraft, { kind: 'derive' }>;
type Item = Draft['items'][number];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

function ItemRow({ item, taken, disabled, onChange, onRemove }: { item: Item; taken: string | null; disabled?: boolean; onChange: (patch: Partial<Item>) => void; onRemove: (() => void) | null }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1">
            <div className={ROW}>
                <Labeled label={t('studio_warehouse.derive.name', 'Name of the new column')}>
                    {(id) => <TextField id={id} value={item.name} disabled={disabled} onChange={(e) => onChange({ name: e.target.value })} />}
                </Labeled>
                <Labeled label={t('studio_warehouse.derive.formula', 'Formula')}>
                    {(id) => <TextField id={id} value={item.formula} disabled={disabled} onChange={(e) => onChange({ formula: e.target.value })} />}
                </Labeled>
                {onRemove ? <Button size="sm" variant="ghost" disabled={disabled} onClick={onRemove}>{t('studio_query.derive.remove', 'Remove this column')}</Button> : null}
            </div>
            {taken ? <p className={MUTED} role="status">{t('studio_query.derive.taken', 'There is already a column called {name}. Pick another name.', { name: taken })}</p> : null}
        </div>
    );
}

export default function DeriveSettings({ draft, onChange, columns, disabled }: SettingsProps<Draft>) {
    const { t } = useTranslation();
    const set = (i: number, patch: Partial<Item>) => onChange({ ...draft, items: draft.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    const takenName = (item: Item): string | null => { const key = columnNameOf(item.name); return key && columns.some((c) => c.key === key) ? key : null; };
    return (
        <div className="flex flex-col gap-2">
            {draft.items.map((item, i) => (
                <ItemRow key={i} item={item} taken={takenName(item)} disabled={disabled} onChange={(patch) => set(i, patch)}
                    onRemove={draft.items.length > 1 ? () => onChange({ ...draft, items: draft.items.filter((_x, j) => j !== i) }) : null} />
            ))}
            <p className={MUTED}>{t('studio_warehouse.derive.hint', 'For example amount * 2, or month(date) for the month of a date.')}</p>
            <p className={MUTED}>{t('studio_query.derive.columns', 'Columns you can use: {names}', { names: columns.map((c) => c.key).join(', ') })}</p>
            <div><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, items: [...draft.items, { name: '', formula: '' }] })}>{t('studio_query.derive.another', 'Add another column')}</Button></div>
        </div>
    );
}
