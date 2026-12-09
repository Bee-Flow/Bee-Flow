import { useMemo, useState } from 'react';

import useDebouncedValue from '@/hooks/useDebouncedValue';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useDeriveProposal, useDerivePreview, useFieldValueCounts } from '@/api/queries/studioDerive';
import type { DeriveProposal, DeriveTryResult, DraftField, SampleRow } from '@/api/studioDerive';

import { previewFieldsOf } from './previewFields';
import { deriveOf, ruleProblems, rowsFromLines } from './deriveModel';
import type { DeriveRule, SplitRequest } from './deriveModel';
import type { Design } from './designOps';
import { measureValues, measuredStats, mergeStats, statsOf } from './fieldStats';
import type { FieldStats } from './fieldStats';
import { countValues, rowsOfValues, takeProposal, takeRefinement } from './wizardModel';
import type { SampleValue } from './wizardModel';
import type { ModelTable } from '../tablesManagerModel';

/**
 * The state behind "Split a column": the draft (its tables and the wizard's rules, kept as one
 * value so an answer that comes back late lands on the draft as it is then), the sample values,
 * the live try-out on them, and the model's proposals with what they found per field.
 */

const PREVIEW_DEBOUNCE_MS = 500;
/** Sample rows a proposal takes at most (the server's limit). */
const MAX_PROPOSE_ROWS = 2000;

export interface SampleState {
    values: SampleValue[];
    loading: boolean;
    /** No stored or file values: the person types examples. */
    typing: boolean;
    /** Rows a proposal sends (file or typed values); null when the server reads the stored ones. */
    proposeRows: SampleRow[] | null;
}

/** The file's rows as a proposal takes them: only the column, at most MAX_PROPOSE_ROWS. */
const fileSample = (rows: SampleRow[], from: string): SampleRow[] => rows.slice(0, MAX_PROPOSE_ROWS).map((r) => ({ [from]: r?.[from] ?? null }));

/** The column's values: counted from the file sample, read from the stored rows, or typed. */
export function useSampleValues(appId: string | null, request: SplitRequest, isSaved: boolean, from: string, typed: string): SampleState {
    const fileRows = request.rows || null;
    const stored = useFieldValueCounts(appId, request.tableId, from, isSaved && !fileRows);
    const known = fileRows ? countValues(fileRows, from) : (stored.data || []);
    const loading = !fileRows && isSaved && !!from && stored.isLoading;
    const typing = !!from && !loading && !known.length;
    if (typing) {
        const typedRows = rowsFromLines(typed, from);
        return { values: countValues(typedRows, from), loading, typing, proposeRows: typedRows };
    }
    return { values: known, loading, typing, proposeRows: fileRows ? fileSample(fileRows, from) : null };
}

/** The rules tried on `rows`, debounced as text: an equal draft gives an equal string, so nothing is asked again. */
function useTried(appId: string | null, tableId: string, table: ModelTable | undefined, rules: DeriveRule[], rows: SampleRow[]) {
    const runnable = rules.filter((r) => !ruleProblems(r, table?.fields || []).length);
    // The fields the wizard just made are not saved yet: the server tries the rules as if they were.
    const fields = previewFieldsOf(table);
    const body = JSON.stringify({ rules: runnable.length ? [...deriveOf(table), ...runnable] : [], rows, fields });
    const debounced = useDebouncedValue(body, PREVIEW_DEBOUNCE_MS);
    const parsed = useMemo(() => JSON.parse(debounced) as { rules: DeriveRule[]; rows: SampleRow[]; fields: DraftField[] }, [debounced]);
    const query = useDerivePreview(appId, tableId, parsed.rules, parsed.rows, parsed.fields);
    return { result: query.data ?? null, loading: query.isFetching || debounced !== body, failed: query.isError };
}

export interface PreviewState {
    result: DeriveTryResult | null;
    loading: boolean;
    failed: boolean;
    /** The preview needs the app to exist on the server (a table not saved yet is tried on the sample rows alone). */
    unavailable: boolean;
}

/** The live preview on the sample values, and the numbers per field measured again with the current rules. */
export function usePreviewAndStats(appId: string | null, tableId: string, table: ModelTable | undefined, rules: DeriveRule[], sample: { values: SampleValue[]; from: string; base: Record<string, FieldStats> }) {
    const preview = useTried(appId, tableId, table, rules, rowsOfValues(sample.values, sample.from));
    const measure = useTried(appId, tableId, table, rules, measureValues(sample.base).map((v) => ({ [sample.from]: v })));
    const stats = useMemo(() => {
        const types = Object.fromEntries((table?.fields || []).map((field) => [String(field.key ?? ''), String(field.type ?? '')]));
        return measuredStats(sample.base, sample.from, measure.result, { rules, types });
    }, [sample.base, sample.from, measure.result, rules, table]);
    return { preview: { ...preview, unavailable: !appId } as PreviewState, stats };
}

/** Fixed rules (no AI), rules proposed by the AI, or one split formula (written by hand or by the AI). */
export type ProposeMethod = 'ai' | 'static' | 'formula';

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** The names the fixed rules give (in English, from the server) in the person's language. */
function inOwnWords(p: DeriveProposal, t: TranslateFn): DeriveProposal {
    const colour = (v: string): string => t(`studio_derive.static_colour_${slug(v)}`, v);
    return {
        ...p,
        fields: (p.fields || []).map((f) => ({
            ...f,
            // A key the table had already comes back as `<key>_2`; it keeps the same name.
            name: t(`studio_derive.static_field_${f.key.replace(/_\d+$/, '')}`, f.name),
            ...(f.key.replace(/_\d+$/, '') === 'colour' && f.options ? { options: f.options.map(colour) } : {}),
        })),
        rules: (p.rules || []).map((r) =>
            r.kind === 'keywords' && (r.target || '').replace(/_\d+$/, '') === 'colour'
                ? { ...r, cases: (r.cases || []).map((c) => ({ ...c, value: typeof c.value === 'string' ? colour(c.value) : c.value })) }
                : r,
        ),
    };
}

export interface Proposals {
    /** Ask for fields from the values (`goal` says what to look for); `static`: fixed rules, no AI; `formula`: one split formula. */
    propose: (goal: string, method?: ProposeMethod) => void;
    /** Ask again for one field, with the values it found nothing in. */
    improve: (key: string, goal: string) => void;
    busy: boolean;
    /** The field an improvement is asked for. */
    improving: string | null;
    error: string | null;
    /** Rules of the last answer the server left out, with why. */
    dropped: NonNullable<DeriveProposal['dropped']>;
    /** The fields the last answer named (so a rule left out can be said by its field's name). */
    droppedFields: DeriveProposal['fields'];
    /** What the proposals measured per field. */
    base: Record<string, FieldStats>;
}

/**
 * The model's proposals, taken into the draft as they come back. A table not saved yet (an import
 * into a new table) is proposed for from its sample rows alone; null without them, and in an app
 * that is not saved yet.
 */
export function useProposals(appId: string | null, tableId: string, input: {
    from: string; rows: SampleRow[] | null; tables: ModelTable[]; saved: boolean; setDesign: (fn: (d: Design) => Design) => void;
    /** A formula proposal goes here instead of into the draft's rules. */
    onFormula?: (p: DeriveProposal) => void;
}): Proposals | null {
    const { t } = useTranslation();
    const mutation = useDeriveProposal(appId, tableId);
    const [base, setBase] = useState<Record<string, FieldStats>>({});
    const [improving, setImproving] = useState<string | null>(null);
    const [last, setLast] = useState<Pick<Proposals, 'dropped' | 'droppedFields'>>({ dropped: [], droppedFields: [] });
    const keepDropped = (p: DeriveProposal) => setLast({ dropped: p.dropped || [], droppedFields: p.fields || [] });
    const { from, rows, tables, setDesign, onFormula } = input;
    const bodyOf = (extra: { goal?: string; targets?: string[]; unmatched?: string[] }) => ({ from, ...extra, ...(rows?.length ? { rows } : {}) });
    if (!appId || !from || !(input.saved || rows?.length)) return null;
    return {
        propose: (goal, method = 'ai') => {
            setImproving(null);
            const body = method === 'static' ? { ...bodyOf({}), mode: 'static' as const } : { ...bodyOf({ goal: goal.trim() || undefined }), ...(method === 'formula' ? { mode: 'formula' as const } : {}) };
            mutation.mutate(body, {
                onSuccess: (answer) => {
                    if (method === 'formula') { onFormula?.(answer); keepDropped(answer); return; }
                    const p = method === 'static' ? inOwnWords(answer, t) : answer;
                    setDesign((d) => takeProposal(d.tables, tableId, d.rules, p));
                    setBase((prev) => mergeStats(prev, statsOf(p)));
                    keepDropped(p);
                },
            });
        },
        improve: (key, goal) => {
            setImproving(key);
            mutation.mutate(bodyOf({ goal: goal.trim() || undefined, targets: [key], unmatched: base[key]?.notFound.values || [] }), {
                onSuccess: (p) => {
                    setDesign((d) => ({ ...d, rules: takeRefinement(tables, tableId, d.rules, key, p).rules }));
                    keepDropped(p);
                },
                onSettled: () => setImproving(null),
            });
        },
        busy: mutation.isPending,
        improving,
        error: mutation.isError ? (mutation.error?.message || t('studio_derive.propose_failed', 'No proposal came back.')) : null,
        ...last,
        base,
    };
}
