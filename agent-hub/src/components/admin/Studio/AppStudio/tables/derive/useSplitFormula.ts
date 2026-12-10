import { useMemo, useState } from 'react';

import useTranslation from '@/hooks/useTranslation';
import type { DeriveProposal } from '@/api/studioDerive';

import { newRule } from './deriveModel';
import type { Design } from './designOps';
import { FORMULA_TYPES, STARTER_FORMULA, formulaDesign, formulaError, formulaKeys, formulaTypes, previewFormula, suggestedType } from './splitFormula';
import type { FormulaRow, FormulaSpec, FormulaType } from './splitFormula';
import type { SampleValue } from './wizardModel';
import type { ModelTable } from '../tablesManagerModel';

/**
 * The "Formula" way of the split wizard: the formula as typed, the names and types given to its
 * fields, what it gives on the sample values (worked out in the browser), and the draft it makes
 * (splitFormula.ts). An answer of "Let the AI write it" replaces the formula and names its fields.
 */

export interface SplitFormula {
    formula: string;
    setFormula: (formula: string) => void;
    /** Why the formula cannot be used yet, or null. */
    error: string | null;
    /** The fields it fills, by key. */
    keys: string[];
    rows: FormulaRow[];
    /** The type per key: as given, else as the sample results suggest. */
    types: Record<string, FormulaType>;
    specs: Record<string, FormulaSpec>;
    setSpec: (key: string, spec: FormulaSpec) => void;
    design: Design;
    /** Take the formula and the fields of a proposal (mode `formula`). */
    takeAnswer: (proposal: DeriveProposal) => void;
}

const isFormulaType = (type: string): type is FormulaType => (FORMULA_TYPES as readonly string[]).includes(type);

export function useSplitFormula(input: { tables: ModelTable[]; tableId: string; from: string; values: SampleValue[] }): SplitFormula {
    const { t } = useTranslation();
    const { tables, tableId, from, values } = input;
    const [formula, setFormula] = useState(STARTER_FORMULA);
    const [specs, setSpecs] = useState<Record<string, FormulaSpec>>({});
    const [ruleId] = useState(() => newRule('formula', '').id);
    const view = useMemo(() => {
        const error = formulaError(formula, from, t);
        const keys = error ? [] : formulaKeys(formula);
        const rows = previewFormula(formula, values.map((v) => v.value), from, keys);
        const byFormula = error ? {} : formulaTypes(formula);
        const suggested = Object.fromEntries(keys.map((k) => [k, suggestedType(rows.map((r) => r.out[k]), byFormula[k] || null)])) as Record<string, FormulaType>;
        const types = Object.fromEntries(keys.map((k) => [k, specs[k]?.type || suggested[k]])) as Record<string, FormulaType>;
        const design = formulaDesign({ tables, tableId, from, formula, ruleId, specs, types });
        return { error, keys, rows, types, design };
    }, [formula, from, t, values, tables, tableId, ruleId, specs]);
    return {
        formula, setFormula, specs, ...view,
        setSpec: (key, spec) => setSpecs((cur) => ({ ...cur, [key]: { ...cur[key], ...spec } })),
        takeAnswer: (p) => {
            const rule = (p.rules || []).find((r) => r.kind === 'formula' && typeof r.formula === 'string');
            if (!rule?.formula) return;
            setFormula(rule.formula);
            setSpecs(Object.fromEntries((p.fields || []).map((f) => [f.key, { name: f.name, ...(isFormulaType(f.type) ? { type: f.type } : {}) }])));
        },
    };
}
