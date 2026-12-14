/**
 * The step list of a recipe: its steps from top to bottom as sentences, each with the rows it
 * leaves, the step whose rows are shown chosen by a click, a step changed, moved or removed (never
 * the first, which names the raw data), and a menu of plain choices to add the next one: six groups
 * (rows, columns, combine, reshape, over rows, model), a group opening its steps. The base of
 * the query editor; the steps are the recipe language's (modelTablesModel.ts), so what is added here
 * is what the server compiles. Nothing is saved here: the owner of the list saves.
 */
import { Fragment, useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { RecipeStep, StepMeasure } from '@/api/studioWarehouseModels';
import { stepText } from '../models/modelTablesModel';
import { choiceTitle } from './StepSettings';
import { STEP_GROUPS, draftOf, type StepChoice, type StepGroupId } from './stepModel';

type T = ReturnType<typeof useTranslation>['t'];

export interface StepListProps {
    steps: RecipeStep[];
    /** Whether any column is there to build on (a step can be added). */
    hasColumns: boolean;
    selected: number;
    /** The step being changed, if any. */
    editing: number | null;
    measures?: StepMeasure[];
    format: (n: number) => string;
    onSelect?: (index: number) => void;
    onEdit: (index: number) => void;
    onMove: (index: number, by: -1 | 1) => void;
    onRemove: (index: number) => void;
    onAdd: (kind: StepChoice) => void;
    /** The panel that finds a formula from examples (code, no assistant): one more plain choice. */
    onExample?: () => void;
    rawName: (id: string) => string;
    disabled?: boolean;
    /** What is drawn after a step (a proposed step at the place it would land). */
    renderAfter?: (index: number) => ReactNode;
    /** Opens the Pictures tab of the table's panel (the model group's picture in time), when the screen has it. */
    onOpenPictures?: () => void;
}

const MUTED = 'text-xs text-[var(--text-tertiary)]';

function rowsText(m: StepMeasure | undefined, format: (n: number) => string, t: T): string {
    if (!m) return '';
    if (m.problem !== null || m.rows === null) return t('studio_query.rows.cannot', 'Cannot run');
    return m.capped ? t('studio_query.rows.more_than', 'more than {n} rows', { n: format(m.rows) }) : t('studio_query.rows.n', '{n} rows', { n: format(m.rows) });
}

function StepRow({ i, step, props, t }: { i: number; step: RecipeStep; props: StepListProps; t: T }) {
    const { selected, editing, measures, format, disabled } = props;
    const m = measures?.find((x) => x.index === i);
    const last = props.steps.length - 1;
    const changeable = i > 0 && draftOf(step) !== null;
    return (
        <li className={`flex flex-col gap-1 rounded-lg border px-3 py-2 border-[var(--border-default)] ${i === selected ? 'ring-1 ring-[var(--accent-primary)]' : ''}`}>
            <div className="flex items-center gap-2">
                <span className="w-5 shrink-0 text-xs text-[var(--text-tertiary)]">{i + 1}</span>
                <button type="button" className="min-w-0 flex-1 text-left text-sm text-[var(--text-primary)]" aria-pressed={i === selected} disabled={!props.onSelect} onClick={() => props.onSelect?.(i)}>
                    {stepText(step, props.rawName, t)}
                </button>
                <span className={`${MUTED} whitespace-nowrap`} data-testid="step-rows">{rowsText(m, format, t)}</span>
            </div>
            {i > 0 ? (
                <div className="flex flex-wrap gap-1 pl-7">
                    <Button size="sm" variant="ghost" disabled={disabled || !changeable || editing === i} onClick={() => props.onEdit(i)}>{t('studio_query.step.change', 'Change')}</Button>
                    <Button size="sm" variant="ghost" disabled={disabled || i < 2} onClick={() => props.onMove(i, -1)}>{t('studio_query.step.up', 'Move up')}</Button>
                    <Button size="sm" variant="ghost" disabled={disabled || i === last} onClick={() => props.onMove(i, 1)}>{t('studio_query.step.down', 'Move down')}</Button>
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => props.onRemove(i)}>{t('studio_warehouse.steps.remove', 'Remove this step')}</Button>
                    {changeable ? null : <span className={MUTED}>{t('studio_query.step.too_rich', 'This step is too detailed for this form. Ask the assistant to change it with Edit.')}</span>}
                </div>
            ) : null}
            {m?.problem ? <p className={`${MUTED} pl-7`} role="status">{m.problem}</p> : null}
        </li>
    );
}

function groupTitle(id: StepGroupId, t: T): string {
    const titles: Record<StepGroupId, string> = {
        rows: t('studio_steps.group.rows', 'Rows'),
        columns: t('studio_steps.group.columns', 'Columns'),
        combine: t('studio_steps.group.combine', 'Combine'),
        reshape: t('studio_steps.group.reshape', 'Reshape'),
        over_rows: t('studio_steps.group.over_rows', 'Over rows'),
        model: t('studio_steps.group.model', 'Model'),
    };
    return titles[id];
}

/** What makes a model of the table: each has its own place on the screen, so the group leads there. */
function ModelGroup({ onOpenPictures, t }: { onOpenPictures?: () => void; t: T }) {
    return (
        <>
            {onOpenPictures ? <Button size="sm" onClick={onOpenPictures}>{t('studio_steps.model.picture', 'Take a picture every day, week or month')}</Button> : null}
            <p className={`${MUTED} w-full`}>{t('studio_steps.model.hint', 'Split a part into its own table with the button above the rows. Keep the history of a column in its panel: click its name.')}</p>
        </>
    );
}

/** The menu of steps to add: the six groups first, the steps of the open one under them. */
function AddMenu(props: StepListProps & { t: T }) {
    const { t } = props;
    const [open, setOpen] = useState<StepGroupId | null>(null);
    const group = STEP_GROUPS.find((g) => g.id === open);
    const off = props.disabled || !props.hasColumns;
    return (
        <div role="group" aria-label={t('studio_query.add.title', 'Add a step')} className="flex flex-col gap-1" data-testid="step-menu">
            <span className="text-xs font-medium text-[var(--text-primary)]">{t('studio_query.add.title', 'Add a step')}</span>
            <div className="flex flex-wrap gap-1">
                {STEP_GROUPS.map((g) => (
                    <Button key={g.id} size="sm" variant="ghost" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}>{groupTitle(g.id, t)}</Button>
                ))}
            </div>
            {group ? (
                <div className="flex flex-wrap gap-2 border-l pl-2 border-[var(--border-default)]" role="group" aria-label={groupTitle(group.id, t)}>
                    {group.steps.map((k: StepChoice) => <Button key={k} size="sm" disabled={off} onClick={() => props.onAdd(k)}>{choiceTitle(k, t)}</Button>)}
                    {group.id === 'columns' && props.onExample ? <Button size="sm" disabled={off} onClick={props.onExample}>{t('studio_query.example.add', 'Add a column by giving results')}</Button> : null}
                    {group.id === 'model' ? <ModelGroup onOpenPictures={props.onOpenPictures} t={t} /> : null}
                </div>
            ) : null}
        </div>
    );
}

export default function StepList(props: StepListProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2" data-testid="step-list">
            <p className={MUTED}>{t('studio_table.words.steps_intro', 'The steps run from top to bottom, from the loaded data to the rows of this table. Click a step to see the rows after it.')}</p>
            <h4 className="text-sm font-semibold">{t('studio_workspace.applied_steps', 'Applied steps')}</h4>
            <ol className="flex flex-col gap-1">
                {props.steps.map((s, i) => <Fragment key={i}><StepRow i={i} step={s} props={props} t={t} />{props.renderAfter?.(i)}</Fragment>)}
            </ol>
            {props.onSelect && props.selected < props.steps.length - 1 ? <span className={MUTED}>{t('studio_workspace.add_after', 'Insert after step {n}', { n: props.selected + 1 })}</span> : null}
            <AddMenu {...props} t={t} />
        </div>
    );
}
