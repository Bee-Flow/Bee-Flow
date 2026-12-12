import { useState, type ReactNode } from 'react';
import { ArrowDownWideNarrow, ArrowLeftRight, BetweenVerticalEnd, Calculator, Columns3, CopyMinus, Filter, Group, Redo2, Undo2, type LucideIcon } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ModelTableView } from '@/api/studioWarehouseModels';
import { Checkbox } from '@/ui/fields';
import { stepText } from '../models/modelTablesModel';
import { actionsFor, columnAction, type ColumnAction } from './recipeActions';
import { choiceTitle } from './StepSettings';
import type { StepChoice, StepDraft } from './stepModel';
import type { useQueryEditor } from './useQueryEditor';
import './queryEditor.css';

type Editor = ReturnType<typeof useQueryEditor>;

function actionNames(t: TranslateFn) {
    return {
        filter: t('studio_workspace.filters', 'Filter'),
        sort: t('studio_workspace.sort', 'Sort preview'),
        keep: t('studio_workspace.choose', 'Choose columns'),
        rename: t('studio_workspace.rename', 'Rename'),
        retype: t('studio_workspace.retype', 'Change type'),
        group: t('studio_workspace.group', 'Group by'),
        join: t('studio_workspace.join', 'Merge'),
        union: t('studio_workspace.append', 'Append'),
        derive: t('studio_workspace.derive', 'Formula'),
        dedupe: t('studio_workspace.dedupe', 'Remove duplicates'),
        drop: t('studio_workspace.drop', 'Remove column'),
        clean: t('studio_workspace.clean', 'Clean key (trim + uppercase)'),
        trim: t('studio_workspace.trim', 'Trim whitespace'),
        lower: t('studio_workspace.lower', 'Lowercase'),
        upper: t('studio_workspace.upper', 'Uppercase'),
        split: t('studio_workspace.split', 'Split at a space'),
        round: t('studio_workspace.round', 'Round number'),
        year: t('studio_workspace.year', 'Extract year'),
        month: t('studio_workspace.month', 'Extract month'),
    };
}

const QUICK = [
    ['filter', Filter], ['sort', ArrowDownWideNarrow], ['keep', Columns3], ['derive', Calculator],
    ['group', Group], ['join', ArrowLeftRight], ['union', BetweenVerticalEnd], ['dedupe', CopyMinus],
] as const satisfies readonly [StepChoice, LucideIcon][];

interface ToolbarProps {
    children?: ReactNode;
    e: Editor;
    disabled: boolean;
    onAdd: (kind: StepChoice) => void;
}

export function RecipeToolbar({ e, disabled, onAdd, children }: ToolbarProps) {
    const { t } = useTranslation();
    const names = actionNames(t);
    const blocked = disabled || !!e.settings || e.save.isPending;
    const unavailable = blocked || e.preview.isPending || !e.columns.length || !!e.preview.error || !!e.preview.data?.errors?.length;
    return (
        <div className="studio-recipe-actions" role="group" aria-label={t('studio_workspace.actions', 'Transform rows and columns')}>
            <button type="button" disabled={blocked || !e.canUndo} onClick={e.undo} title={t('studio_workspace.undo', 'Undo step change')}>
                <Undo2 size={16} aria-hidden />
            </button>
            <button type="button" disabled={blocked || !e.canRedo} onClick={e.redo} title={t('studio_workspace.redo', 'Redo step change')}>
                <Redo2 size={16} aria-hidden />
            </button>
            <span className="studio-recipe-divider" />
            {QUICK.map(([id, Icon]) => (
                <button key={id} type="button" title={choiceTitle(id, t)} disabled={unavailable} onClick={() => onAdd(id)}>
                    <Icon size={15} aria-hidden />{names[id]}
                </button>
            ))}
            {children}
        </div>
    );
}

export function ColumnTools({ e, column, disabled, onStart }: { e: Editor; column: string; disabled: boolean; onStart: (draft: StepDraft) => void }) {
    const { t } = useTranslation();
    const names = actionNames(t);
    const type = e.columns.find((c) => c.key === column)?.type;
    const start = (id: ColumnAction) => onStart(columnAction(id, column, e.columns, e.inputs));
    return (
        <fieldset className="studio-column-actions" disabled={disabled}>
            <legend>{t('studio_workspace.action_for', 'Transform {key}', { key: column })}</legend>
            {actionsFor(type).map((id) => (
                <button key={id} type="button" disabled={id === 'drop' && e.columns.length <= 1} onClick={() => start(id)}>
                    {names[id]}
                </button>
            ))}
        </fieldset>
    );
}

/** Let the editor see precisely which published steps their local draft would replace. */
export function ConflictReview({ table, name, onCheck }: { table: ModelTableView; name: (ref: string) => string; onCheck: (confirmed: boolean) => void }) {
    const { t } = useTranslation();
    return (
        <div className="studio-recipe-conflict" role="alert">
            <strong>{t('studio_workspace.confirmation', 'Publishing will replace these newer steps')}</strong>
            <ol>
                {table.steps.map((step, index) => (
                    <li key={index}>{stepText({ [step.kind]: step.body }, name, t)}</li>
                ))}
            </ol>
            <label>
                <Checkbox onChange={(event) => onCheck(event.target.checked)} />
                {t('studio_workspace.review_change', 'I have reviewed the newer published steps')}
            </label>
        </div>
    );
}

export function useConflictReview(e: Editor, table: ModelTableView, name: (ref: string) => string) {
    const [reviewed, setReviewed] = useState('');
    const current = JSON.stringify(table.steps);
    return {
        blocked: e.conflict && reviewed !== current,
        review: e.conflict && <ConflictReview key={current} table={table} name={name}
            onCheck={(checked) => setReviewed(checked ? current : '')} />,
    };
}
