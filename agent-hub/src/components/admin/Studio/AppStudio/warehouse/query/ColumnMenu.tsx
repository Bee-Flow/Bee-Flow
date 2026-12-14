import { useEffect, useRef, useState } from 'react';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronDown, Filter, X } from 'lucide-react';
import type { Row } from '@/api/studioWarehouse';
import useTranslation from '@/hooks/useTranslation';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import { Button } from '@/ui/Button';
import { Checkbox, SearchField } from '@/ui/fields';
import type { ColumnProfile } from './ProfileHeader';
import { columnChoices, selectionFilter, type Choice } from './columnValues';
import type { StepDraft } from './stepModel';

interface ColumnMenuProps {
    column: ColumnProfile;
    rows: Row[];
    onAdd: (draft: StepDraft) => void;
    onConfigure: (key: string) => void;
}

function ValueChecklist({ values, onFilter }: { values: Choice[]; onFilter: (chosen: Choice['value'][]) => void }) {
    const { t } = useTranslation();
    const [query, search] = useState('');
    const [selection, select] = useState<Choice['value'][]>([]);
    const shown = values.map(({ value, count }) => ({
        value, count, label: value ?? t('studio_workspace.filter_null', 'No value'),
    })).filter((item) => item.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    const toggle = (value: Choice['value']) => select((prev) => prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]);
    const current = values.map(({ value }) => value).filter((value) => selection.includes(value));
    return (
        <fieldset className="studio-filter-values">
            <legend>{t('studio_workspace.filter_sample', 'Keep values from the preview')}</legend>
            {values.length > 5 && <SearchField value={query} onChange={search} label={t('studio_workspace.filter_find', 'Find a value')} />}
            <div className="studio-filter-list">
                {shown.map(({ value, label, count }) => (
                    <label key={JSON.stringify(value)}>
                        <Checkbox checked={selection.includes(value)} onChange={() => toggle(value)} />
                        <span className="truncate whitespace-pre" title={label}>{label}</span>
                        <small aria-hidden>{count}</small>
                    </label>
                ))}
                {!shown.length && <span role="status">{t('studio_workspace.filter_none', 'No matching values')}</span>}
            </div>
            <p>{t('studio_workspace.filter_all_rows', 'Counts are for the preview. The step filters all rows.')}</p>
            <Button type="button" size="sm" variant="primary" icon={Filter} disabled={!current.length} onClick={() => onFilter(current)}>
                {t('studio_workspace.filter_selected', 'Add filter ({n} selected)', { n: current.length })}
            </Button>
        </fieldset>
    );
}

function ColumnOptions({ column, rows, onAdd, onConfigure, close }: ColumnMenuProps & { close: () => void }) {
    const { t } = useTranslation();
    const heading = useRef<HTMLDivElement>(null);
    useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
    const values = columnChoices(column, rows);
    const sort = (desc: boolean) => onAdd({ kind: 'sort', items: [{ column: column.key, desc }] });
    return (
        <div className="studio-filter-menu">
            <div ref={heading} tabIndex={-1} className="flex items-center justify-between gap-2 font-semibold outline-none">
                <span className="truncate" title={column.key}>{column.key}</span>
                <Button type="button" icon={X} variant="ghost" size="sm" aria-label={t('studio_workspace.filter_close', 'Close column menu')} onClick={close} />
            </div>
            <div className="studio-filter-order" role="group" aria-label={t('studio_workspace.sort', 'Sort preview')}>
                <Button type="button" size="sm" icon={ArrowUpNarrowWide} onClick={() => sort(false)}>{t('studio_workspace.sort_up', 'Ascending')}</Button>
                <Button type="button" size="sm" icon={ArrowDownWideNarrow} onClick={() => sort(true)}>{t('studio_workspace.sort_down', 'Descending')}</Button>
            </div>
            <Button type="button" icon={Filter} variant="ghost" size="sm" onClick={() => onConfigure(column.key)}>
                {t('studio_workspace.filter_custom', 'Filter by condition…')}
            </Button>
            {!!values.length && <ValueChecklist values={values} onFilter={(chosen) => onAdd(selectionFilter(column.key, chosen))} />}
        </div>
    );
}

/** A draft step goes through the same recipe history as a step from the side panel. */
export default function ColumnMenu(props: ColumnMenuProps) {
    const { t } = useTranslation();
    const anchor = useRef<HTMLButtonElement>(null);
    const [open, show] = useState(false);
    const title = t('studio_workspace.column_menu', 'Sort or filter {name}', { name: props.column.key });
    const close = () => { show(false); anchor.current?.focus({ preventScroll: true }); };
    return (
        <>
            <button type="button" className="studio-filter-trigger" aria-expanded={open} aria-haspopup="dialog"
                aria-label={title} title={title} ref={anchor} onClick={() => show(!open)}>
                <ChevronDown size={15} aria-hidden />
            </button>
            <AnchoredMenu anchorRef={anchor} open={open} onClose={close} role="dialog" aria-label={title} width={292} align="right"
                onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) show(false); }}>
                <ColumnOptions {...props} close={close} onAdd={(draft) => { close(); props.onAdd(draft); }}
                    onConfigure={(key) => { close(); props.onConfigure(key); }} />
            </AnchoredMenu>
        </>
    );
}
