/**
 * The settings of one step, added or changed: the form of its kind with a title that reads as a
 * sentence, and the buttons that take it or leave it. Nothing is saved here and nothing is built
 * here: the draft becomes a step (stepModel.ts) that the server checks with its kind's own check.
 */
import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { RecipeColumn } from '@/api/studioWarehouseModels';
import { KeepSettings, RenameSettings, SortSettings } from './settings/ColumnSettings';
import DeriveSettings from './settings/DeriveSettings';
import FilterSettings from './settings/FilterSettings';
import PivotSettings from './settings/PivotSettings';
import GroupSettings from './settings/GroupSettings';
import JoinSettings from './settings/JoinSettings';
import RetypeSettings from './settings/RetypeSettings';
import { ConditionalSettings, UnpivotSettings } from './settings/ShapeSettings';
import { DedupeSettings, UnionSettings } from './settings/TableSettings';
import WindowSettings from './settings/WindowSettings';
import type { RawTableInfo, StepDraft } from './stepModel';

export interface StepSettingsProps {
    draft: StepDraft;
    onChange: (draft: StepDraft) => void;
    /** The columns of the step before this one. */
    columns: RecipeColumn[];
    rawTables: RawTableInfo[];
    ready: boolean;
    adding: boolean;
    onApply: () => void;
    onCancel: () => void;
    disabled?: boolean;
    /** What the server says of the step as it is typed (the formula of a new column). */
    extra?: ReactNode;
    /** The rows of the preview: the values a step turning values into columns offers. */
    rows?: ReadonlyArray<Record<string, unknown>>;
    /** The most values such a step turns into columns (the server's cap; 0: no cap). */
    pivotMax?: number;
}

/** The plain name of a kind of step, as the list of choices and the settings title say it. */
export function choiceTitle(kind: StepDraft['kind'], t: ReturnType<typeof useTranslation>['t']): string {
    const titles: Record<StepDraft['kind'], string> = {
        filter: t('studio_query.choice.filter', 'Keep only some rows'),
        derive: t('studio_query.choice.derive', 'Add a column from a formula'),
        join: t('studio_query.choice.join', 'Add columns from another table'),
        group: t('studio_query.choice.group', 'Group the rows and add up'),
        union: t('studio_query.choice.union', 'Add the rows of another table'),
        dedupe: t('studio_query.choice.dedupe', 'Keep the newest row per key'),
        keep: t('studio_query.choice.keep', 'Choose the columns to keep'),
        rename: t('studio_query.choice.rename', 'Rename columns'),
        retype: t('studio_query.choice.retype', 'Read columns as a number, a date or yes/no'),
        conditional: t('studio_query.choice.conditional', 'Add a column with conditions'),
        unpivot: t('studio_query.choice.unpivot', 'Turn month columns into rows'),
        pivot: t('studio_steps.choice.pivot', 'Turn values into columns'),
        sort: t('studio_query.choice.sort', 'Sort the preview'),
        window: t('studio_time.choice.window', 'Add a running total, a rank or a share'),
    };
    return titles[kind];
}

type FormProps = Pick<StepSettingsProps, 'draft' | 'onChange' | 'columns' | 'rawTables' | 'disabled' | 'rows' | 'pivotMax'>;

/** The forms of the steps that reshape the rows or work over them. */
function ShapeForm({ draft, onChange, columns, rawTables, disabled, rows, pivotMax }: FormProps) {
    const common = { columns, rawTables, disabled };
    switch (draft.kind) {
        case 'unpivot': return <UnpivotSettings draft={draft} onChange={onChange} {...common} />;
        case 'pivot': return <PivotSettings draft={draft} onChange={onChange} rows={rows ?? []} max={pivotMax ?? 0} {...common} />;
        case 'window': return <WindowSettings draft={draft} onChange={onChange} {...common} />;
        default: return null;
    }
}

function Form(props: FormProps) {
    const { draft, onChange, columns, rawTables, disabled } = props;
    const common = { columns, rawTables, disabled };
    switch (draft.kind) {
        case 'filter': return <FilterSettings draft={draft} onChange={onChange} {...common} />;
        case 'derive': return <DeriveSettings draft={draft} onChange={onChange} {...common} />;
        case 'join': return <JoinSettings draft={draft} onChange={onChange} {...common} />;
        case 'group': return <GroupSettings draft={draft} onChange={onChange} {...common} />;
        case 'union': return <UnionSettings draft={draft} onChange={onChange} {...common} />;
        case 'dedupe': return <DedupeSettings draft={draft} onChange={onChange} {...common} />;
        case 'keep': return <KeepSettings draft={draft} onChange={onChange} {...common} />;
        case 'rename': return <RenameSettings draft={draft} onChange={onChange} {...common} />;
        case 'retype': return <RetypeSettings draft={draft} onChange={onChange} {...common} />;
        case 'conditional': return <ConditionalSettings draft={draft} onChange={onChange} {...common} />;
        case 'sort': return <SortSettings draft={draft} onChange={onChange} {...common} />;
        default: return <ShapeForm {...props} />;
    }
}

export default function StepSettings({ draft, onChange, columns, rawTables, ready, adding, onApply, onCancel, disabled, extra, rows, pivotMax }: StepSettingsProps) {
    const { t } = useTranslation();
    const form = useRef<HTMLFormElement>(null);
    useEffect(() => {
        if (form.current) {
            form.current.focus({ preventScroll: true });
            form.current.scrollIntoView?.({ block: 'nearest' });
        }
    }, []);
    return (
        <form ref={form} tabIndex={-1} aria-label={choiceTitle(draft.kind, t)} className="flex flex-col gap-3 rounded-lg border p-3 border-[var(--border-default)]" data-testid="step-settings" onSubmit={(e) => { e.preventDefault(); if (ready && !disabled) onApply(); }}>
            <h3 className="text-sm font-medium text-[var(--text-primary)]">{choiceTitle(draft.kind, t)}</h3>
            <Form draft={draft} onChange={onChange} columns={columns} rawTables={rawTables} disabled={disabled} rows={rows} pivotMax={pivotMax} />
            {extra}
            <div className="flex gap-2">
                <Button size="sm" variant="primary" type="submit" disabled={disabled || !ready}>{adding ? t('studio_query.step.add', 'Add this step') : t('studio_query.step.apply', 'Apply the change')}</Button>
                <Button size="sm" variant="ghost" type="button" onClick={onCancel}>{t('studio_warehouse.create.cancel', 'Cancel')}</Button>
            </div>
        </form>
    );
}
