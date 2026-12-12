import Toggle from '@/components/shared/Toggle';
import { RepeatableList, inputCls } from '@/components/admin/product-website/fields';
import useTranslation from '@/hooks/useTranslation';
import { TextField } from './kit';

/**
 * The matrix part of a pivot's panel: a pivot that reads measures. The measures it shows, the fields
 * down the side and across the top (a field, or a date at a level), subtotals and the download. The
 * server reads every number under the viewer's own access (server/appStudio/measureMatrix.mts).
 */

type Entry = { path?: string; date?: string; level?: string };

const LEVELS = ['day', 'month', 'quarter', 'year'] as const;

export interface MatrixProps {
    matrixMeasures?: string[];
    matrixRows?: Entry[];
    matrixColumns?: Entry[];
    subtotals?: boolean;
    exportable?: boolean;
}

interface Props {
    props: MatrixProps;
    patch: (change: Record<string, unknown>) => void;
    disabled?: boolean;
}

/** A field entry as the list edits it: one text and an optional level that makes it a date. */
const valueOf = (e: Entry): string => e.date ?? e.path ?? '';
const entryOf = (text: string, level: string): Entry => (level ? { date: text, level } : { path: text });

function FieldList({ label, add, items, onChange, disabled }: { label: string; add: string; items: Entry[] | undefined; onChange: (items: Entry[]) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    return (
        <fieldset disabled={disabled} className="min-w-0">
            <RepeatableList
                label={label}
                items={items || []}
                onChange={onChange}
                makeNew={() => ({ path: '' })}
                addLabel={add}
                itemLabel={(e) => valueOf(e)}
                renderItem={(e, update) => (
                    <div className="grid grid-cols-[1fr_auto] gap-2">
                        <input type="text" className={inputCls} value={valueOf(e)} onChange={(ev) => update(entryOf(ev.target.value, e.level ?? ''))} placeholder={t('studio_reports.inspector.matrix_field', 'Field, such as status or customer.region')} spellCheck={false} />
                        <select className={inputCls} value={e.level ?? ''} onChange={(ev) => update(entryOf(valueOf(e), ev.target.value))} aria-label={t('studio_reports.inspector.matrix_level', 'Period of a date field')}>
                            <option value="">{t('studio_reports.inspector.matrix_not_date', 'Not a date')}</option>
                            {LEVELS.map((l) => <option key={l} value={l}>{t(`studio_reports.level.${l}`, l)}</option>)}
                        </select>
                    </div>
                )}
            />
        </fieldset>
    );
}

export default function MatrixFields({ props, patch, disabled }: Props) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3" data-matrix-fields="">
            <TextField
                label={t('studio_reports.inspector.matrix_measures', 'Measures of a matrix (keys, separated by commas)')}
                value={(props.matrixMeasures ?? []).join(', ')}
                onChange={(v) => patch({ matrixMeasures: v.split(',').map((x) => x.trim()).filter(Boolean) })}
                disabled={disabled}
            />
            <p className="text-xs text-[var(--text-secondary)]">{t('studio_reports.inspector.matrix_hint', 'With measures here the pivot becomes a matrix the server reads: every number follows the viewer’s own access. The row groups, column groups and values above are not used then.')}</p>
            <FieldList label={t('studio_reports.inspector.matrix_rows', 'Fields down the side')} add={t('studio_reports.inspector.matrix_add_row', 'Add a field down the side')} items={props.matrixRows} onChange={(matrixRows) => patch({ matrixRows })} disabled={disabled} />
            <FieldList label={t('studio_reports.inspector.matrix_columns', 'Fields across the top')} add={t('studio_reports.inspector.matrix_add_column', 'Add a field across the top')} items={props.matrixColumns} onChange={(matrixColumns) => patch({ matrixColumns })} disabled={disabled} />
            <Toggle label={t('studio_reports.inspector.subtotals', 'Subtotals after each group of the first field')} checked={!!props.subtotals} onChange={(v) => patch({ subtotals: v })} disabled={disabled} size="sm" />
            <Toggle label={t('studio_reports.inspector.exportable', 'Offer a download (CSV or spreadsheet)')} checked={!!props.exportable} onChange={(v) => patch({ exportable: v })} disabled={disabled} size="sm" />
        </div>
    );
}
