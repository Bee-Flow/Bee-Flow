import { Cable, Table2, Workflow } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { FieldIcon } from './FieldIcon';
import { fieldTypeWord } from './fieldTypeWords';
import type { ModelTable } from './tablesManagerModel';

type LayerProps = {
    table: ModelTable;
    onOpenSources?: () => void;
    onOpenModel?: (tableId: string) => void;
    onGenerate: (kind: 'grid') => void;
    dirty: boolean;
    saving: boolean;
};

/** A source owns its columns. A recipe owns its output. Only that output can go on a screen. */
export default function LayerDetail({ table, onOpenSources, onOpenModel, onGenerate, dirty, saving }: LayerProps) {
    const { t } = useTranslation();
    const raw = table.layer === 'raw';
    const open = raw ? onOpenSources : onOpenModel && (() => onOpenModel(table.id));
    return (
        <section className="studio-layer-detail" data-testid="managed-table">
            <h2>{table.name || table.key}</h2>
            <p>{raw
                ? t('studio_workspace.raw_detail', 'Only the owner can see these source rows. Transform them into a model table to use them on a screen.')
                : t('studio_workspace.model_detail', 'The transformation steps define these fields. Refresh the table to update its rows. Screens can read the result.')}
            </p>
            <div className="flex flex-wrap gap-2">
                {open && <Button icon={raw ? Cable : Workflow} size="sm" onClick={open} disabled={dirty || saving}>
                    {raw ? t('studio_workspace.sources', 'Sources') : t('studio_workspace.edit_steps', 'Edit steps')}
                </Button>}
                {!raw && <Button icon={Table2} size="sm" disabled={saving} onClick={() => onGenerate('grid')}>
                    {t('studio_apps_tables.manager.make_grid', 'Make a grid')}
                </Button>}
            </div>
            {dirty && open && <p>{t('studio_workspace.save_layer', 'Save the table changes before switching to a different tool.')}</p>}
            <ul>
                {table.fields?.map((field) => (
                    <li key={field.id || field.key}>
                        <span><FieldIcon type={field.type || 'text'} />{field.name || field.key}</span>
                        <code>{field.key}</code>
                        <span>{fieldTypeWord(t, field.type || 'text')}</span>
                    </li>
                ))}
            </ul>
        </section>
    );
}
