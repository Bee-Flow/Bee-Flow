import { useState } from 'react';
import { ArrowRight, Link2, Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import { isWarehouseTable, type ModelTable } from './tablesManagerModel';
import type { RelationEdge } from './relationOps';

interface Props {
    tables: ModelTable[];
    links: RelationEdge[];
    onAdd: (connection: { source: string; target: string }) => void;
    onSelect: (id: string | null) => void;
    selected?: string;
    disabled?: boolean;
}

const labelFor = (t: ModelTable) => t.name || t.key;

/** The same child-to-parent operation as a drag. Works with a keyboard or a small screen. */
function AddLink({ tables, onAdd, disabled }: Pick<Props, 'tables' | 'onAdd' | 'disabled'>) {
    const { t } = useTranslation();
    const [source, setSource] = useState('');
    const [target, setTarget] = useState('');
    const children = tables.filter((table) => !isWarehouseTable(table));
    const child = children.find((table) => table.id === source);
    const parent = tables.find((table) => table.id === target);
    const choose = t('studio_workspace.link_pick', 'Choose a table');
    if (tables.length < 2 || !children.length) return <p className="text-sm">{t('studio_workspace.link_more', 'Add another table to create a relationship.')}</p>;
    return (
        <fieldset disabled={disabled} className="studio-link-add">
            <legend>{t('studio_workspace.link_new', 'New relationship')}</legend>
            <label>{t('studio_workspace.link_from', 'Child table (many)')}
                <Select value={source} onChange={(e) => {
                    setSource(e.target.value);
                    if (target === e.target.value) setTarget('');
                }}>
                    <option value="">{choose}</option>
                    {children.map((table) => <option key={table.id} value={table.id}>{labelFor(table)}</option>)}
                </Select>
            </label>
            <label>{t('studio_workspace.link_to', 'Parent table (one)')}
                <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">{choose}</option>
                    {tables.filter((table) => table.id !== source && table.layer !== 'raw').map((table) => <option key={table.id} value={table.id}>{labelFor(table)}</option>)}
                </Select>
            </label>
            {child && parent ? <p>{t('studio_workspace.link_result', 'Creates a link field in {child}. Each row can reference one row in {parent}.', {
                child: labelFor(child), parent: labelFor(parent),
            })}</p> : null}
            <Button icon={Link2} size="sm" variant="primary" disabled={!child || !parent} onClick={() => onAdd({ source, target })}>
                {t('studio_workspace.make_link', 'Add relationship')}
            </Button>
        </fieldset>
    );
}

export default function RelationshipPicker({ tables, links, selected, onSelect, onAdd, disabled }: Props) {
    const { t } = useTranslation();
    const names = new Map(tables.map((table) => [table.id, labelFor(table)]));
    const valid = links.filter((link) => !link.dangling);
    return (
        <>
            {selected ? <Button icon={Plus} size="sm" onClick={() => onSelect(null)} disabled={disabled}>
                {t('studio_workspace.link_new', 'New relationship')}
            </Button> : <AddLink tables={tables} onAdd={onAdd} disabled={disabled} />}
            {valid.length ? (
                <section className="studio-current-links">
                    <h3>{t('studio_workspace.links', 'Relationships')}</h3>
                    {valid.map((link) => (
                        <button key={link.id} type="button" aria-pressed={link.id === selected} onClick={() => onSelect(link.id)}>
                            <span>{names.get(link.fromTableId)} <ArrowRight size={14} aria-hidden /> {names.get(link.toTableId || '')}</span>
                            <span>{link.fieldName || link.fieldKey}</span>
                        </button>
                    ))}
                </section>
            ) : null}
        </>
    );
}
