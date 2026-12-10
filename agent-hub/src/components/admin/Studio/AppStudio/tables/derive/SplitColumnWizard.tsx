import { useMemo, useState } from 'react';

import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { useDraftDryRun } from '@/api/queries/studioDerive';

import FieldsStep from './FieldsStep';
import FormulaStep from './FormulaStep';
import type { FieldActions } from './FieldsStep';
import SourceStep from './SourceStep';
import { DestinationStep, ReviewStep } from './SplitWizardSteps';
import type { DestinationKind, DryRunState } from './SplitWizardSteps';
import { previewFieldsOf } from './previewFields';
import { deriveOf, derivedFieldKeys, linkableKeys, ruleProblems } from './deriveModel';
import type { SplitRequest } from './deriveModel';
import { addFallbackRule, addHandField, removeField, renameField, replaceRule, setFieldType, setRuleKind } from './designOps';
import type { Design } from './designOps';
import { useProposals, usePreviewAndStats, useSampleValues } from './useSplitWizard';
import { useSplitFormula } from './useSplitFormula';
import type { ProposeMethod } from './useSplitWizard';
import type { FieldStats } from './fieldStats';
import { applyWizard } from './wizardApply';
import { fieldColumns, nearlyUnique } from './wizardModel';
import type { ModelTable } from '../tablesManagerModel';

/**
 * "Split a column": a panel on the right that turns one field into derived fields.
 * (1) the column, its most frequent values and what to get out of it; (2) the fields, proposed
 * by the model as the step opens and shown on the sample values, each one improved or edited in
 * plain words; (3) where they go (this table, or a separate details table when there are many);
 * (4) a review with how many stored rows the rules fill. With the "Formula" way, step 2 is one
 * split formula instead (FormulaStep): its object's keys are the fields. The result goes into the draft model;
 * the existing Save changes stores it and fills the stored rows.
 */

export interface SplitColumnWizardProps {
    appId: string | null;
    tables: ModelTable[];
    request: SplitRequest;
    /** The table exists on the server: its stored rows can be read and the rules tried. */
    isSaved: boolean;
    onApply: (tables: ModelTable[]) => void;
    onClose: () => void;
}

type Step = 1 | 2 | 3 | 4;
const NO_STATS: Record<string, FieldStats> = {};

function useFieldActions(tableId: string, from: string, before: ModelTable | undefined, setDesign: (fn: (d: Design) => Design) => void): FieldActions {
    return {
        onRename: (k, name) => setDesign((d) => renameField(d, tableId, k, name)),
        onType: (k, type) => setDesign((d) => setFieldType(d, tableId, k, type)),
        onKind: (ruleId, kind) => setDesign((d) => setRuleKind(d, ruleId, kind)),
        onRule: (rule) => setDesign((d) => replaceRule(d, rule)),
        onRemoveRule: (ruleId) => setDesign((d) => ({ ...d, rules: d.rules.filter((r) => r.id !== ruleId) })),
        onRemoveField: (k) => setDesign((d) => removeField(d, tableId, k, before)),
        onAddRule: (k) => setDesign((d) => addFallbackRule(d, k, from)),
    };
}

/** The unsaved rules (the table's own first) counted over the stored rows in the last step. */
function useReviewDryRun(appId: string | null, table: ModelTable | undefined, design: Design, on: boolean): DryRunState {
    const runnable = design.rules.filter((r) => !ruleProblems(r, table?.fields || []).length);
    const draft = on && runnable.length ? { rules: [...deriveOf(table), ...runnable], fields: previewFieldsOf(table) } : null;
    const query = useDraftDryRun(appId, table?.id || '', draft);
    return { data: query.data ?? null, loading: query.isFetching, error: query.isError ? (query.error?.message || '') : null, unavailable: !appId };
}

/**
 * The draft of step 2 and what feeds it: the sample values, the model's proposals, and the rules
 * made with them, or (the "Formula" way) the draft made from the formula alone (useSplitFormula).
 */
function useDraft({ appId, tables, request, isSaved }: SplitColumnWizardProps, input: { from: string; typed: string; method: ProposeMethod }) {
    const { from, typed, method } = input;
    const tableId = request.tableId;
    const [ruled, setDesign] = useState<Design>({ tables, rules: [] });
    const samples = useSampleValues(appId, request, isSaved, from, typed);
    const split = useSplitFormula({ tables, tableId, from, values: samples.values });
    const proposals = useProposals(appId, tableId, { from, rows: samples.proposeRows, tables, saved: isSaved, setDesign, onFormula: split.takeAnswer });
    const byFormula = method === 'formula';
    return { samples, split, proposals, setDesign, byFormula, design: byFormula ? split.design : ruled };
}

/** Whether each step may go on. */
function readyOf(w: { from: string; design: Design; table: ModelTable | undefined; formulaError: string | null; links: Record<string, string>; details: string | null; resultError?: string }): Record<Step, boolean> {
    return {
        1: !!w.from,
        2: w.design.rules.length > 0 && w.design.rules.every((r) => !ruleProblems(r, w.table?.fields || []).length) && !w.formulaError,
        3: Object.values(w.links).every((name) => name.trim() !== '') && (w.details === null || w.details.trim() !== ''),
        4: !w.resultError,
    };
}

function useWizard(props: SplitColumnWizardProps) {
    const { appId, tables, request, isSaved } = props;
    const { t } = useTranslation();
    const [step, setStep] = useState<Step>(1);
    const [from, setFrom] = useState(request.from || '');
    const [goal, setGoal] = useState('');
    const [method, setMethod] = useState<ProposeMethod>('static');
    const [typed, setTyped] = useState('');
    const [links, setLinks] = useState<Record<string, string>>({});
    const [destination, setDestination] = useState<DestinationKind>('fields');
    const [detailsName, setDetailsName] = useState('');
    const tableId = request.tableId;
    const before = tables.find((tb) => tb.id === tableId);
    const { samples, split, proposals, setDesign, byFormula, design } = useDraft(props, { from, typed, method });
    const table = design.tables.find((tb) => tb.id === tableId);
    const { preview, stats } = usePreviewAndStats(appId, tableId, table, byFormula ? [] : design.rules, { values: samples.values, from, base: proposals?.base || NO_STATS });
    const result = useMemo(() => applyWizard(design.tables, tableId, design.rules, links, {
        t, destination: destination === 'details' ? { kind: 'details', name: detailsName, before } : { kind: 'fields' },
    }), [design, tableId, links, t, destination, detailsName, before]);
    const dryRun = useReviewDryRun(isSaved ? appId : null, table, design, step === 4);
    const had = new Set((before?.fields || []).map((f) => f.key));
    const newFields = (table?.fields || []).filter((f) => !had.has(f.key)).length;
    const ready = readyOf({ from, design, table, formulaError: byFormula ? split.error : null, links, details: destination === 'details' ? detailsName : null, resultError: result.error });
    const next = () => {
        if (step === 1 && !byFormula && proposals && !design.rules.length && !proposals.busy) proposals.propose(goal, method);
        setStep((step + 1) as Step);
    };
    const pickDestination = (kind: DestinationKind) => {
        setDestination(kind);
        // With a details table only the split column itself can get a list of its values.
        if (kind === 'details') setLinks((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => k === from)));
        if (kind === 'details' && !detailsName) setDetailsName(t('studio_derive.details_default', '{table} details', { table: table?.name || table?.key || '' }));
    };
    return {
        t, step, setStep, next, from, setFrom, goal, setGoal, method, setMethod, typed, setTyped, table, before, design, setDesign, samples, proposals, preview, stats, split,
        links, setLinks, destination, pickDestination, detailsName, setDetailsName, result, dryRun, ready, newFields, had,
        columns: fieldColumns(table, design.rules),
        actions: useFieldActions(tableId, from, before, setDesign),
        linkable: linkableKeys(table, [...(nearlyUnique(samples.values) ? [] : [from]), ...(destination === 'details' ? [] : derivedFieldKeys(design.rules))]),
    };
}

type Wizard = ReturnType<typeof useWizard>;

function WizardFooter({ w, onApply, onClose }: { w: Wizard; onApply: (tables: ModelTable[]) => void; onClose: () => void }) {
    const { t, step, setStep, ready, result } = w;
    return (
        <>
            {step > 1 ? <Button variant="ghost" size="sm" onClick={() => setStep((step - 1) as Step)}>{t('studio_derive.back', 'Back')}</Button> : (
                <Button variant="ghost" size="sm" onClick={onClose}>{t('common.cancel', 'Cancel')}</Button>
            )}
            {step < 4 ? (
                <Button variant="primary" size="sm" disabled={!ready[step]} onClick={w.next}>{t('studio_derive.next', 'Next')}</Button>
            ) : (
                <Button variant="primary" size="sm" disabled={!ready[4]} onClick={() => { onApply(result.tables); onClose(); }}>{t('studio_derive.apply', 'Add to the model')}</Button>
            )}
        </>
    );
}

const STEP_TITLES: Record<Step, [string, string]> = {
    1: ['studio_derive.step_source', 'The column'],
    2: ['studio_derive.step_rules', 'The fields to make'],
    3: ['studio_derive.step_destination', 'Where the values go'],
    4: ['studio_derive.step_review', 'Review'],
};

function StepBody({ w, request, tables }: { w: Wizard; request: SplitRequest; tables: ModelTable[] }) {
    const table = w.table as ModelTable;
    if (w.step === 1) {
        return <SourceStep table={table} from={w.from} onFrom={w.setFrom} values={w.samples.values} loading={w.samples.loading}
            typed={w.typed} onTyped={w.samples.typing ? w.setTyped : null} goal={w.goal} onGoal={w.setGoal} method={w.method} onMethod={w.setMethod} />;
    }
    if (w.step === 2 && w.method === 'formula') {
        return <FormulaStep before={w.before} from={w.from} goal={w.goal} split={w.split} proposals={w.proposals} />;
    }
    if (w.step === 2) {
        return <FieldsStep table={table} from={w.from} goal={w.goal} values={w.samples.values} columns={w.columns} preview={w.preview} stats={w.stats}
            proposals={w.proposals} isNew={(k) => !w.had.has(k)} actions={w.actions}
            onAddByHand={(name) => { const res = addHandField(w.design, request.tableId, name, w.from); w.setDesign(() => res.design); return res.key; }} />;
    }
    if (w.step === 3) {
        return <DestinationStep table={table} newFields={w.newFields} destination={w.destination} onDestination={w.pickDestination}
            detailsName={w.detailsName} onDetailsName={w.setDetailsName} keys={w.linkable} links={w.links} onLinks={w.setLinks} />;
    }
    return <ReviewStep before={tables} after={w.result.tables} tableId={request.tableId} error={w.result.error} dryRun={w.dryRun} />;
}

export default function SplitColumnWizard(props: SplitColumnWizardProps) {
    const w = useWizard(props);
    const { t, step, table } = w;
    if (!table) return null;
    const [key, en] = STEP_TITLES[step];
    return (
        <Modal open onClose={props.onClose} placement="right" size="lg"
            title={t('studio_derive.wizard_title', 'Split a column')}
            description={t('studio_derive.step_of', 'Step {n} of 4: {title}', { n: step, title: t(key, en) })}
            footer={<WizardFooter w={w} onApply={props.onApply} onClose={props.onClose} />}>
            <StepBody w={w} request={props.request} tables={props.tables} />
        </Modal>
    );
}
