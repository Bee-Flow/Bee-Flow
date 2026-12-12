import { useState } from 'react';
import { ArrowRight, Cable, Database, Search, Workflow } from 'lucide-react';
import { Button } from '@/ui/Button';
import useTranslation from '@/hooks/useTranslation';
import type { ModelTableView } from '@/api/studioWarehouseModels';
import { hasDraft } from '../query/recipeDraft';
import { refusalText } from '../sourcesModel';
import { useModelActions, type ModelInputs } from './ModelActions';
import type { TableCard } from './tablesMapModel';
import { CardStatusLabel } from './TableDetails';

interface Props extends ModelInputs {
    from?: string;
    onAdd: () => void;
    onOpenSource: (id: string) => void;
}

function RecipeRow({ table, card, draft, open }: { table: ModelTableView; card?: TableCard; draft: boolean; open: () => void }) {
    const { t, resolvedLocale } = useTranslation();
    return (
        <li data-model-table={table.key}>
            <button type="button" onClick={open} data-layer="model">
                <span className="studio-data-glyph"><Workflow size={18} aria-hidden /></span>
                <span className="min-w-0 flex-1">
                    <strong className="block truncate">{table.name}</strong>
                    <span className="block truncate text-xs text-[var(--text-secondary)]">
                        {table.from ? t('studio_warehouse.models.from', 'From {name}', { name: table.from.name }) : null}
                    </span>
                </span>
                <span>{table.steps.length === 1 ? t('studio_workspace.step', '1 step') : t('studio_workspace.steps', '{n} steps', { n: table.steps.length })}</span>
                <span>{table.rows === null ? null : t('studio_warehouse.models.rows', '{n} rows', { n: table.rows.toLocaleString(resolvedLocale) })}</span>
                {draft ? <strong>{t('studio_table.draft.on_card', 'Draft')}</strong> : null}
                {card ? <CardStatusLabel card={card} /> : null}
                <ArrowRight size={16} aria-hidden />
            </button>
        </li>
    );
}

export default function TransformHome(p: Props) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const { actions, dialog, create } = useModelActions(p, p.from);
    const { read, appId, disabled } = p;
    const label = t('studio_workspace.find_query', 'Find a query or input table');
    const error = read.error ?? read.modelsError;
    if (error) return <p className="p-4 text-sm" role="alert">{refusalText(error, t)}</p>;
    if (!appId || !read.models) return <p className="p-4 text-sm" role="status">{t('studio_warehouse.models.loading', 'Loading the model tables…')}</p>;
    const matches = (table: { name: string }) => table.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
    const inputs = read.models.rawTables.filter(matches);
    const models = read.models.tables.filter(matches);
    const card = (id: string) => read.map?.cards.find((c) => c.id === id);
    return (
        <section className="studio-data-content" data-testid="transform-home">
            <div className="studio-command">
                <div className="mr-auto">
                    <h2>{t('studio_workspace.transform_title', 'Transform data')}</h2>
                    <p>{t('studio_workspace.transform_note', 'Start with loaded data or open a model table. Filter, join, calculate and group rows without changing the source.')}</p>
                </div>
                <Button icon={Cable} onClick={p.onAdd} variant="primary">{t('studio_workspace.manage_sources', 'Manage sources')}</Button>
            </div>
            <div className="studio-command">
                <label className="studio-search mr-auto"><Search size={16} aria-hidden />
                    <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={label} placeholder={label} />
                </label>
                {actions}
            </div>
            <section>
                <h3>{t('studio_warehouse.models.title', 'Model tables')}</h3>
                <p>{t('studio_workspace.recipe_note', 'Steps run again after each scheduled refresh. Publish changes when the preview looks right.')}</p>
                {models.length ? <ul className="studio-object-list">
                    {models.map((m) => <RecipeRow key={m.id} table={m} card={card(m.id)} draft={hasDraft(appId, m.id)} open={() => p.onMade(m.id)} />)}
                </ul> : <p className="studio-empty-line">{search ? t('studio_workspace.no_match', 'No matching tables.') : t('studio_workspace.no_models', 'Choose a loaded table below to start your first transformation.')}</p>}
            </section>
            <section>
                <h3>{t('studio_table.words.loaded_data', 'Loaded data')}</h3>
                <p>{t('studio_workspace.inputs_note', 'These tables keep the original rows. Each can feed several model tables.')}</p>
                <ul className="studio-object-list">
                    {inputs.map((raw) => {
                        const source = card(raw.id)?.sourceId;
                        return (
                            <li key={raw.id} data-layer="raw" className="flex flex-wrap items-center gap-2 p-3">
                                <span className="studio-data-glyph"><Database size={18} aria-hidden /></span>
                                <strong className="mr-auto">{raw.name}</strong>
                                <span>{t('studio_workspace.columns', '{n} columns', { n: raw.fields.length })}</span>
                                {source ? <Button size="sm" variant="ghost" onClick={() => p.onOpenSource(source)}>{t('studio_workspace.view_source', 'View source')}</Button> : null}
                                <Button size="sm" icon={Workflow} disabled={disabled || !create} onClick={() => create?.(raw.id)}>{t('studio_workspace.transform', 'Transform')}</Button>
                            </li>
                        );
                    })}
                </ul>
                {!inputs.length ? <p className="studio-empty-line">{search ? t('studio_workspace.no_match', 'No matching tables.') : t('studio_table.words.no_loaded', 'Load a source first: a model table is made from the data it loads.')}</p> : null}
            </section>
            {dialog}
        </section>
    );
}
