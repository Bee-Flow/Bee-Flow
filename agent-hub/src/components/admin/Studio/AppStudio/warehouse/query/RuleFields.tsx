import useTranslation from '@/hooks/useTranslation';
import type { ModelTableView } from '@/api/studioWarehouseModels';
import { Select, TextField } from '@/ui/fields';
import Labeled from '../Labeled';
import { ColumnChecks, ColumnSelect, TableSelect } from './settings/parts';
import { ruleChoices, type RuleDraft, type RuleKind } from './qualityRule';
import type { RawTableInfo } from './stepModel';

interface Props {
    table: ModelTableView;
    inputs: RawTableInfo[];
    draft: RuleDraft;
    patch: (values: Partial<RuleDraft>) => void;
}

function ReferenceFields({ inputs, draft, patch }: Props) {
    const { t } = useTranslation();
    const target = inputs.find((r) => r.id === draft.table);
    if (!inputs.length) return <p>{t('studio_workspace.loadReference', 'Load a second table to check a relationship.')}</p>;
    const choose = (table: string) => {
        const fields = inputs.find((r) => r.id === table)?.fields ?? [];
        patch({ table, toField: fields.find((c) => c.key === draft.field)?.key ?? fields[0]?.key ?? '' });
    };
    return (
        <div className="grid min-w-0 grid-cols-2 gap-3">
            <TableSelect label={t('studio_workspace.matchTable', 'Reference table')} rawTables={inputs} value={draft.table} onChange={choose} />
            <ColumnSelect label={t('studio_workspace.matchColumn', 'Reference column')} value={draft.toField} columns={target?.fields ?? []} onChange={(toField) => patch({ toField })} />
        </div>
    );
}

function RuleInput(props: Props) {
    const { t } = useTranslation();
    const { draft, patch, table } = props;
    switch (draft.kind) {
        case 'row_count': return (
            <div className="grid grid-cols-2 gap-3">
                <Labeled label={t('studio_workspace.atLeast', 'Minimum rows')}>{(id) => <TextField type="number" min={0} id={id} value={draft.min} onChange={(e) => patch({ min: e.target.value })} />}</Labeled>
                <Labeled label={t('studio_workspace.atMost', 'Maximum rows')}>{(id) => <TextField type="number" min={0} id={id} value={draft.max} onChange={(e) => patch({ max: e.target.value })} />}</Labeled>
            </div>
        );
        case 'unique': return <ColumnChecks label={t('studio_workspace.useKeys', 'Key columns · choose up to 8')} columns={table.fields} value={draft.fields} onChange={(fields) => patch({ fields })} />;
        case 'expression': return (
            <Labeled label={t('studio_workspace.eachRow', 'Condition for every row')}>{(id) => <>
                <TextField id={id} maxLength={4000} value={draft.expr} onChange={(e) => patch({ expr: e.target.value })} />
                <span className="wrap-anywhere">{t('studio_query.derive.columns', 'Columns you can use: {names}', { names: table.fields.map((f) => f.key).join(', ') })}</span>
            </>}</Labeled>
        );
        default: return (
            <>
                <ColumnSelect label={t('studio_workspace.checkColumn', 'Column to check')} value={draft.field} columns={table.fields} onChange={(field) => patch({ field })} />
                {draft.kind === 'relationship' ? <ReferenceFields {...props} /> : null}
                {draft.kind === 'allowed_values' ? (
                    <Labeled label={t('studio_workspace.checkValues', 'One allowed value per line · up to 100')}>{(id) =>
                        <textarea id={id} rows={4} className="rounded-lg border border-[var(--ui-border)] p-2 text-sm" value={draft.values} onChange={(e) => patch({ values: e.target.value })} />}
                    </Labeled>
                ) : null}
            </>
        );
    }
}

export default function RuleFields(props: Props) {
    const { t } = useTranslation();
    const { patch, draft } = props;
    return (
        <>
            <Labeled label={t('studio_workspace.checkName', 'Rule name (optional)')}>{(id) =>
                <TextField id={id} value={draft.name} maxLength={120} onChange={(e) => patch({ name: e.target.value })} />}
            </Labeled>
            <Labeled label={t('studio_workspace.checkType', 'Rule')}>{(id) => (
                <Select id={id} value={draft.kind} onChange={(e) => patch({ kind: e.target.value as RuleKind })}>
                    {Object.entries(ruleChoices(t)).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
                </Select>
            )}</Labeled>
            <RuleInput {...props} />
            <fieldset className="studio-rule-level">
                <legend>{t('studio_workspace.onFailure', 'If the data fails this check')}</legend>
                <label><input type="radio" name="severity" checked={draft.severity === 'warn'} onChange={() => patch({ severity: 'warn' })} />
                    {t('studio_workspace.qualityWarn', 'Warn and use the new data')}</label>
                <label><input type="radio" name="severity" checked={draft.severity === 'block'} onChange={() => patch({ severity: 'block' })} />
                    {t('studio_workspace.qualityBlock', 'Keep the current data until the owner reviews it')}</label>
            </fieldset>
        </>
    );
}
