/**
 * What one row of a model table is, at the top of its panel: "One row per Order no. and Line", with a
 * change in place (the fields that are unique together, and the person's own words for a row). Every
 * refresh checks it: rows that repeat it are held for the owner. Beside it, "Split into its own table"
 * opens the split panel on the right (SplitPanel.tsx), and "Make this a model" the plan for the whole
 * table (MakeModelPanel.tsx); a model the assistant proposed for this table shows below as a card.
 */
import { useState } from 'react';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { ModelTableView } from '@/api/studioWarehouseModels';
import { splitApi } from '@/api/studioWarehouseSplit';
import type { SplitApi } from '@/api/studioWarehouseSplit';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import Labeled from '../Labeled';
import { ColumnChecks } from '../query/settings/parts';
import { refusalText } from '../sourcesModel';
import { useModelChange } from './modelTableQueries';
import { useModelProposals } from '@/hooks/appBuilderStream/modelProposals';
import MakeModelPanel from './MakeModelPanel';
import ModelProposalCard from './ModelProposalCard';
import SplitPanel from './SplitPanel';
import { grainText } from './splitModel';

type T = ReturnType<typeof useTranslation>['t'];

export interface TableShapeProps {
    appId: string;
    table: ModelTableView;
    disabled?: boolean;
    /** Open "Make this a model" at once (the next step of a table that repeats itself). */
    startMaking?: boolean;
    /** Injectable for tests. */
    api?: SplitApi;
}

function GrainForm({ appId, table, api, onDone, t }: { appId: string; table: ModelTableView; api: SplitApi; onDone: () => void; t: T }) {
    const [fields, setFields] = useState<string[]>(table.grain?.fields ?? []);
    const [label, setLabel] = useState(table.grain?.label ?? '');
    const save = useModelChange(appId, () => api.setGrain(appId, table.id, { fields, label: label.trim() || null }));
    const onSave = () => save.mutate(undefined, {
        onSuccess: (r) => {
            if (r.repeats) toast.info(t('studio_split.grain.repeats', '{n} rows repeat this now: the next refresh holds them for you.', { n: r.repeats }));
            else toast.success(t('studio_split.grain.saved', 'Saved. Every refresh checks it.'));
            onDone();
        },
        onError: (e) => toast.error(refusalText(e, t)),
    });
    return (
        <div className="flex flex-col gap-2" data-testid="grain-form">
            <ColumnChecks label={t('studio_split.grain.fields', 'Unique together')} value={fields} columns={table.fields} onChange={setFields} />
            <Labeled label={t('studio_split.grain.words', 'One row is (optional, for example "an order line")')}>
                {(id) => <TextField id={id} value={label} onChange={(e) => setLabel(e.target.value)} />}
            </Labeled>
            <div className="flex gap-2">
                <Button size="sm" variant="primary" busy={save.isPending} onClick={onSave}>{t('studio_split.grain.save', 'Save')}</Button>
                <Button size="sm" variant="ghost" onClick={onDone}>{t('studio_split.cancel', 'Cancel')}</Button>
            </div>
        </div>
    );
}

export default function TableShape({ appId, table, disabled = false, startMaking = false, api = splitApi }: TableShapeProps) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    const [splitting, setSplitting] = useState(false);
    const [making, setMaking] = useState(startMaking);
    const proposals = useModelProposals(table.id);
    return (
        <section className="flex flex-col gap-2" aria-label={t('studio_split.grain.title', 'What one row is')} data-testid="table-shape">
            <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-[var(--text-primary)]" data-testid="grain-text">{grainText(table.grain, table.fields, t)}</p>
                {!editing ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setEditing(true)}>{t('studio_split.grain.change', 'Change')}</Button> : null}
                <Button size="sm" variant="secondary" disabled={disabled || table.fields.length < 2} onClick={() => setSplitting(true)}>{t('studio_split.open', 'Split into its own table')}</Button>
                <Button size="sm" variant="secondary" disabled={disabled || table.fields.length < 2} onClick={() => setMaking(true)}>{t('studio_model.open', 'Make this a model')}</Button>
            </div>
            {proposals.map((p) => <ModelProposalCard key={p.at} appId={appId} proposal={p} tableName={table.name} fields={table.fields} disabled={disabled} />)}
            {editing ? <GrainForm appId={appId} table={table} api={api} onDone={() => setEditing(false)} t={t} /> : null}
            {splitting ? <SplitPanel appId={appId} table={table} disabled={disabled} api={api} onClose={() => setSplitting(false)} /> : null}
            {making ? <MakeModelPanel appId={appId} table={table} disabled={disabled} onClose={() => setMaking(false)} /> : null}
        </section>
    );
}
