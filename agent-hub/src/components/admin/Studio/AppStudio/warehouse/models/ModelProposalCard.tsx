/**
 * A model the assistant proposed for a flat model table (app_propose_model), as a dashed card: the
 * tables of things it makes, each with its key, its columns and its rows, and how many rows have no
 * key (they stay, under Unknown). Apply makes it through the same route as the "Make this a model"
 * panel; Dismiss forgets it. A change that drops columns in use asks first, as the panel does.
 */
import { useState } from 'react';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { dismissModelProposal, type ModelProposal } from '@/hooks/appBuilderStream/modelProposals';
import { fieldsInUseOf } from '@/api/studioWarehouseModels';
import type { ImpactItem } from '@/api/studioWarehouseModels';
import { modelPlanApi } from '@/api/studioWarehouseModelPlan';
import type { ModelPlanApi } from '@/api/studioWarehouseModelPlan';
import { Button } from '@/ui/Button';
import { ImpactConfirm } from '../map/ImpactList';
import { refusalText } from '../sourcesModel';
import { useModelChange } from './modelTableQueries';
import { inputOfProposal, thingLine } from './makeModelModel';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

export interface ModelProposalCardProps {
    appId: string;
    proposal: ModelProposal;
    /** The name and the fields of the table it is for. */
    tableName: string;
    fields: ReadonlyArray<{ key: string; name: string }>;
    disabled?: boolean;
    /** Injectable for tests. */
    api?: ModelPlanApi;
}

export default function ModelProposalCard({ appId, proposal: p, tableName, fields, disabled = false, api = modelPlanApi }: ModelProposalCardProps) {
    const { t, resolvedLocale } = useTranslation();
    const format = (n: number) => new Intl.NumberFormat(resolvedLocale).format(n);
    const [inUse, setInUse] = useState<ImpactItem[] | null>(null);
    const apply = useModelChange(appId, (confirm: boolean) => api.makeModel(appId, p.tableId, inputOfProposal(p, confirm)));
    const send = (confirm = false) => apply.mutate(confirm, {
        onSuccess: (r) => { dismissModelProposal(p); toast.success(t('studio_model.done', '{n} tables are made and linked; they are filled in a moment.', { n: r.things.length })); },
        onError: (e) => { const used = fieldsInUseOf(e); if (used) setInUse(used); else toast.error(refusalText(e, t)); },
    });
    return (
        <div className="flex flex-col gap-1 rounded-lg border border-dashed px-3 py-2 border-[var(--accent-primary)]" data-testid="model-proposal" role="group" aria-label={t('studio_model.proposal', 'Proposed model for {table}', { table: tableName })}>
            <span className={MUTED}>{t('studio_model.proposal', 'Proposed model for {table}', { table: tableName })}</span>
            <ul className="flex flex-col gap-0.5">
                {p.things.map((x) => {
                    const c = p.counts.find((y) => y.key === x.key);
                    return (
                        <li key={x.key} className="text-sm text-[var(--text-primary)]">
                            {thingLine(x, fields, t)}
                            {c ? <span className={`${MUTED} ml-2`}>{c.unknownRows
                                ? t('studio_model.card_rows_unknown', '{rows} rows; {unknown} rows without a key stay under Unknown', { rows: format(c.rows), unknown: format(c.unknownRows) })
                                : t('studio_model.card_rows', '{rows} rows', { rows: format(c.rows) })}</span> : null}
                        </li>
                    );
                })}
            </ul>
            <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={disabled} busy={apply.isPending} onClick={() => send()}>{t('studio_table.proposal.apply', 'Apply')}</Button>
                <Button size="sm" variant="ghost" onClick={() => dismissModelProposal(p)}>{t('studio_table.proposal.dismiss', 'Dismiss')}</Button>
            </div>
            <ImpactConfirm items={inUse} onCancel={() => setInUse(null)} onConfirm={() => { setInUse(null); send(true); }} />
        </div>
    );
}
