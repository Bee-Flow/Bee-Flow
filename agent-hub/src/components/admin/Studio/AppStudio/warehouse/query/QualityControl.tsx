import { useState } from 'react';
import { Pencil, Plus, ScanLine, ShieldCheck, Trash2 } from 'lucide-react';
import type { CheckInput, CheckView, ModelTablesApi, ModelTableView } from '@/api/studioWarehouseModels';
import useTranslation from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { useModelChange } from '../models/modelTableQueries';
import { refusalText } from '../sourcesModel';
import ChecksList, { checkText } from './ChecksList';
import RuleFields from './RuleFields';
import { qualityRule, ruleChoices, ruleDraft, type RuleDraft } from './qualityRule';
import type { RawTableInfo } from './stepModel';

interface Props {
    api: ModelTablesApi;
    appId: string;
    table: ModelTableView;
    inputs: RawTableInfo[];
    name: (ref: string) => string;
    format: (n: number) => string;
    disabled: boolean;
    changed: boolean;
    version?: number;
}

interface Dialog extends Props { close: () => void }

function CheckResult({ failures, count, format }: { failures: number; count: boolean; format: Props['format'] }) {
    const { t } = useTranslation();
    const problem = count
        ? t('studio_workspace.outsideRange', 'The current row count is outside the range.')
        : t('studio_workspace.ruleFailed', 'Rows that fail this check · {n}', { n: format(failures) });
    return <p role="status" className="studio-rule-result" data-failed={failures > 0}>
        {failures ? problem : t('studio_workspace.rulePassed', 'The current data passes this check.')}
    </p>;
}

type Editing = { index?: number; previous?: CheckView; remove?: boolean };

function RuleEditor({ api, appId, table, inputs, format, version, name, close, back, editing }: Dialog & { back: () => void; editing: Editing }) {
    const { t } = useTranslation();
    const { previous, index, remove } = editing;
    const [expectedVersion] = useState(version);
    const [draft, setDraft] = useState(() => ruleDraft(table, inputs, previous));
    const change = useModelChange(appId, (body: CheckInput) => api.check(appId, table.id, body));
    const check = qualityRule(draft);
    const stale = expectedVersion !== version;
    const patch = (values: Partial<RuleDraft>) => { change.reset(); setDraft({ ...draft, ...values }); };
    const send = (action: CheckInput['action']) => {
        if (stale || expectedVersion === undefined || (!check && !remove)) return;
        change.mutate({ action, expectedVersion, ...(index !== undefined && { index }), ...(check && !remove && { check }) }, {
            onSuccess: ({ saved }) => {
                if (!saved) return;
                toast.success(remove ? t('studio_workspace.ruleRemoved', 'Check removed.') : t('studio_workspace.ruleSaved', 'Check saved for the next refresh.'));
                close();
            },
        });
    };
    const lock = change.isPending || stale || (!remove && !check);
    return (
        <div className="flex flex-col gap-4">
            {remove && previous ? (
                <div className="flex flex-col gap-2 wrap-anywhere">
                    <strong>{t('studio_workspace.removeConfirm', 'Remove this check from future refreshes?')}</strong>
                    <p>{checkText(previous, name, format, t)}</p>
                </div>
            ) : (
                <fieldset disabled={change.isPending || stale} className="flex min-w-0 flex-col gap-3">
                    <RuleFields table={table} inputs={inputs} draft={draft} patch={patch} />
                </fieldset>
            )}
            {stale ? <p role="alert">{t('studio_workspace.modelChanged', 'The data model changed. Review the current version and try again.')}</p> : null}
            {change.error && !stale ? <p role="alert">{refusalText(change.error, t)}</p> : null}
            {change.data?.failures !== undefined && !stale
                ? <CheckResult failures={change.data.failures} count={draft.kind === 'row_count'} format={format} /> : null}
            <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="ghost" onClick={back} disabled={change.isPending}>{t('studio_workspace.dashboard_cancel', 'Cancel')}</Button>
                {remove
                    ? <Button variant="danger" disabled={lock} onClick={() => send('remove')}>{t('studio_workspace.removeCheck', 'Remove check')}</Button>
                    : <>
                        <Button disabled={lock} icon={ScanLine} onClick={() => send('review')}>{t('studio_workspace.tryRule', 'Test on current data')}</Button>
                        <Button disabled={lock} variant="primary" onClick={() => send(previous ? 'edit' : 'add')}>{t('studio_workspace.saveCheck', 'Save check')}</Button>
                    </>}
            </div>
        </div>
    );
}

function QualityDialog(props: Dialog) {
    const { t } = useTranslation();
    const { table, close, changed, version, name, format } = props;
    const [editing, setEditing] = useState<Editing | null>(null);
    const checks = table.checkList ?? [];
    const readOnly = changed || version === undefined;
    const actions = (previous: CheckView, index: number) => !readOnly && Object.hasOwn(ruleChoices(t), previous.kind) ? (
        <div className="flex items-center gap-1">
            <Button icon={Pencil} size="sm" onClick={() => setEditing({ index, previous })}>{t('studio_workspace.editCheck', 'Edit check')}</Button>
            <Button variant="ghost" icon={Trash2} size="sm" onClick={() => setEditing({ index, previous, remove: true })}>{t('studio_workspace.removeCheck', 'Remove check')}</Button>
        </div>
    ) : null;
    return (
        <Modal open onClose={close} size="lg" disableBackdropClose={!!editing}
            title={t('studio_workspace.ruleTitle', 'Quality checks · {table}', { table: table.name })}>
            <div className="studio-query studio-checks flex flex-col gap-4 text-sm">
                {editing ? <RuleEditor {...props} editing={editing} back={() => setEditing(null)} /> : <>
                    <p>{t('studio_workspace.ruleHint', 'Check every refresh before new rows reach your app. You can show a warning or keep the last good data for review.')}</p>
                    {checks.length ? <ChecksList tableName={name} format={format} checks={checks} actions={actions} /> : null}
                    {changed ? <p role="status">{t('studio_workspace.ruleDraft', 'Publish or discard your draft steps before changing checks.')}</p> : null}
                    {checks.length >= 50 ? <p>{t('studio_workspace.checkLimit', 'This table already has 50 checks. Edit or remove an existing check.')}</p> : null}
                    <div className="flex justify-end">
                        <Button variant="primary" icon={Plus} disabled={readOnly || checks.length >= 50} onClick={() => setEditing({})}>
                            {t('studio_workspace.addCheck', 'Add check')}
                        </Button>
                    </div>
                </>}
            </div>
        </Modal>
    );
}

export default function QualityControl(props: Props) {
    const { t } = useTranslation();
    const [show, setShow] = useState(false);
    return <>
        <button type="button" disabled={props.disabled} onClick={() => setShow(true)}>
            <ShieldCheck size={16} aria-hidden />{t('studio_workspace.checks', 'Quality checks')}
        </button>
        {show ? <QualityDialog {...props} close={() => setShow(false)} /> : null}
    </>;
}
