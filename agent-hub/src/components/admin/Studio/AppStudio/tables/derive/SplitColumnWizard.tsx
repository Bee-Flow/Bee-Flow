import { useMemo, useState } from 'react';

import Modal from '@/components/shared/Modal';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { useDeriveProposal, useDerivePreview, useDeriveSampleRows } from '@/api/queries/studioDerive';
import type { DeriveProposal, DraftField, SampleRow } from '@/api/studioDerive';

import { DestinationStep, ReviewStep, RulesStep, SourceStep } from './SplitWizardSteps';
import type { PreviewState } from './SplitWizardSteps';
import { previewFieldsOf } from './previewFields';
import {
    addFieldToTable, applyWizard, deriveOf, derivedFieldKeys, distinctRows, linkableKeys, ruleProblems, rowsFromLines, withFreshIds,
} from './deriveModel';
import type { DeriveRule, SplitRequest } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

/**
 * "Split a column": a panel on the right that turns one field into derived fields.
 * (1) the source field and ~20 of its values, (2) the fields to make from it, by hand
 * or proposed by the model, each with a live preview on those values, (3) where the
 * values go (fields here, or a new linked table of the distinct values), (4) a review.
 * The result goes into the draft model; the existing Save changes stores it.
 */

export type { SplitRequest } from './deriveModel';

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
const PREVIEW_DEBOUNCE_MS = 500;

function useSamples(appId: string | null, request: SplitRequest, isSaved: boolean, from: string, typed: string) {
    const stored = useDeriveSampleRows(appId, request.tableId, isSaved && !request.rows);
    const rows = request.rows || stored.data || [];
    const picked = from ? distinctRows(rows, from) : [];
    return {
        samples: picked.length ? picked : (from ? rowsFromLines(typed, from) : []),
        loading: !request.rows && isSaved && stored.isLoading,
        fromRows: picked.length > 0,
    };
}

interface PreviewInput {
    appId: string | null;
    tableId: string;
    table: ModelTable | undefined;
    rules: DeriveRule[];
    samples: SampleRow[];
    isSaved: boolean;
}

/**
 * The complete rules (the table's own first, so a new rule can read their targets) tried
 * on the samples, PREVIEW_DEBOUNCE_MS after the last edit. Debounced as text: an equal
 * draft gives an equal string, so nothing is asked again while nothing changed.
 */
function usePreview({ appId, tableId, table, rules, samples, isSaved }: PreviewInput): PreviewState {
    const runnable = rules.filter((r) => !ruleProblems(r, table?.fields || []).length);
    // The fields the wizard just made are not saved yet: the server tries the rules as if they were.
    const fields = previewFieldsOf(table);
    const body = JSON.stringify({ rules: runnable.length ? [...deriveOf(table), ...runnable] : [], rows: samples, fields });
    const debounced = useDebouncedValue(body, PREVIEW_DEBOUNCE_MS);
    const parsed = useMemo(() => JSON.parse(debounced) as { rules: DeriveRule[]; rows: SampleRow[]; fields: DraftField[] }, [debounced]);
    const query = useDerivePreview(isSaved ? appId : null, tableId, parsed.rules, parsed.rows, parsed.fields);
    return { result: query.data ?? null, loading: query.isFetching || debounced !== body, failed: query.isError, unavailable: !isSaved };
}

function useWizard({ appId, tables, request, isSaved }: SplitColumnWizardProps) {
    const { t } = useTranslation();
    const [step, setStep] = useState<Step>(1);
    const [from, setFrom] = useState(request.from || '');
    const [draft, setDraft] = useState<ModelTable[]>(tables);
    const [rules, setRules] = useState<DeriveRule[]>([]);
    const [links, setLinks] = useState<Record<string, string>>({});
    const [typed, setTyped] = useState('');
    const table = draft.find((tb) => tb.id === request.tableId);
    const samples = useSamples(appId, request, isSaved, from, typed);
    const preview = usePreview({ appId, tableId: request.tableId, table, rules, samples: samples.samples, isSaved });
    const proposal = useDeriveProposal(appId, request.tableId);

    const createField = (spec: { name: string; type: string; key?: string }) => {
        const res = addFieldToTable(draft, request.tableId, spec);
        if (res.field) setDraft(res.tables);
        return (res.field?.key as string | undefined) ?? null;
    };
    const takeProposal = (p: DeriveProposal) => {
        let next = draft;
        for (const f of p.fields || []) {
            if ((next.find((tb) => tb.id === request.tableId)?.fields || []).some((x) => x.key === f.key)) continue;
            next = addFieldToTable(next, request.tableId, { name: f.name || f.key, type: f.type, key: f.key }).tables;
        }
        setDraft(next);
        setRules((prev) => [...prev, ...withFreshIds(p.rules || [], [...deriveOf(table), ...prev])]);
    };
    const propose = isSaved && from ? {
        run: (goal: string) => proposal.mutate({ from, goal: goal.trim() || undefined }, { onSuccess: takeProposal }),
        busy: proposal.isPending,
        error: proposal.isError ? (proposal.error?.message || t('studio_derive.propose_failed', 'No proposal came back.')) : null,
    } : null;
    const result = useMemo(() => applyWizard(draft, request.tableId, rules, links, t), [draft, request.tableId, rules, links, t]);
    const ready: Record<Step, boolean> = {
        1: !!from,
        2: rules.length > 0 && rules.every((r) => !ruleProblems(r, table?.fields || []).length),
        3: Object.values(links).every((name) => name.trim() !== ''),
        4: !result.error,
    };
    return {
        t, step, setStep, from, setFrom, table, rules, setRules, links, setLinks, typed, setTyped,
        samples, preview, propose, createField, result, ready,
        linkable: linkableKeys(table, [from, ...derivedFieldKeys(rules)]),
    };
}

function WizardFooter({ w, onApply, onClose }: { w: ReturnType<typeof useWizard>; onApply: (tables: ModelTable[]) => void; onClose: () => void }) {
    const { t, step, setStep, ready, result } = w;
    return (
        <>
            {step > 1 ? <Button variant="ghost" size="sm" onClick={() => setStep((step - 1) as Step)}>{t('studio_derive.back', 'Back')}</Button> : (
                <Button variant="ghost" size="sm" onClick={onClose}>{t('common.cancel', 'Cancel')}</Button>
            )}
            {step < 4 ? (
                <Button variant="primary" size="sm" disabled={!ready[step]} onClick={() => setStep((step + 1) as Step)}>{t('studio_derive.next', 'Next')}</Button>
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
            {step === 1 ? (
                <SourceStep table={table} from={w.from} onFrom={w.setFrom} samples={w.samples.fromRows ? w.samples.samples : []} loading={w.samples.loading}
                    typed={w.typed} onTyped={w.samples.fromRows ? null : w.setTyped} />
            ) : step === 2 ? (
                <RulesStep table={table} from={w.from} rules={w.rules} onRules={w.setRules} onCreateField={w.createField} preview={w.preview} propose={w.propose} />
            ) : step === 3 ? (
                <DestinationStep table={table} keys={w.linkable} links={w.links} onLinks={w.setLinks} />
            ) : (
                <ReviewStep before={props.tables} after={w.result.tables} tableId={props.request.tableId} error={w.result.error} />
            )}
        </Modal>
    );
}
