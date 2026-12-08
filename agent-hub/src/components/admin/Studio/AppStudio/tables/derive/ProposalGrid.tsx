import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { DeriveTryResult } from '@/api/studioDerive';

import { fillText } from './fieldStats';
import type { FieldStats } from './fieldStats';
import { highlightParts } from './wizardModel';
import type { FieldColumn, SampleValue } from './wizardModel';

/**
 * The preview grid of step 2: one row per sample value, one column per field the rules fill.
 * The value's text shows where each found value sits in it (underlined, no coloured background);
 * a column header gives the field's name, its type and how often it was found, and opens the
 * field's editor.
 */

const TH = 'sticky top-0 border-b px-2 py-1 text-left align-bottom font-normal bg-[var(--bg-primary)] border-[var(--border-default)]';
const TD = 'border-b px-2 py-1 align-top border-[var(--border-default)]';

function typeLabel(type: string, t: TranslateFn): string {
    return t(`studio_apps_tables.designer.type_${type}`, type);
}

function cellText(v: unknown): string {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '–';
    if (Array.isArray(v)) return v.join(', ');
    if (typeof v === 'boolean') return v ? '✓' : '✗';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

export interface ProposalGridProps {
    from: string;
    fromName: string;
    values: SampleValue[];
    columns: FieldColumn[];
    result: DeriveTryResult | null;
    stats: Record<string, FieldStats>;
    onOpen: (key: string) => void;
}

function Header({ column, stats, previewFill, samples, onOpen }: { column: FieldColumn; stats?: FieldStats; previewFill?: number; samples: number; onOpen: (key: string) => void }) {
    const { t } = useTranslation();
    const fill = fillText(stats, previewFill, samples, t);
    return (
        <th className={TH} scope="col">
            <button type="button" className="flex flex-col items-start text-left hover:underline" onClick={() => onOpen(column.key)}
                aria-label={t('studio_derive.open_field', 'Edit the field {field}', { field: column.name })}>
                <span className="text-xs font-medium text-[var(--text-primary)]">{column.name}</span>
                <span className="text-[11px] text-[var(--text-secondary)]">{[typeLabel(column.type, t), fill].filter(Boolean).join(' · ')}</span>
            </button>
        </th>
    );
}

function SourceCell({ text, found }: { text: string; found: unknown[] }) {
    return (
        <td className={`${TD} max-w-[16rem] text-[var(--text-secondary)]`}>
            {highlightParts(text, found).map((part, i) => (part.hit
                // Parts of one text in a fixed order: the position is their identity.
                ? <mark key={i} className="bg-transparent font-semibold text-[var(--text-primary)] underline decoration-[var(--text-secondary)] underline-offset-2">{part.text}</mark>
                : <span key={i}>{part.text}</span>))}
        </td>
    );
}

export default function ProposalGrid({ from, fromName, values, columns, result, stats, onOpen }: ProposalGridProps) {
    const { t } = useTranslation();
    const outputs = new Map((result?.rows || []).map((r) => [String(r.input?.[from] ?? ''), r.output || {}]));
    return (
        <div className="max-h-[28rem] overflow-auto rounded-md border border-[var(--border-default)]">
            <table className="w-full text-[11px]" data-testid="proposal-grid">
                <thead>
                    <tr>
                        <th className={TH} scope="col"><span className="text-xs font-medium text-[var(--text-primary)]">{fromName}</span></th>
                        {columns.map((c) => <Header key={c.key} column={c} stats={stats[c.key]} previewFill={result?.fill?.[c.key]} samples={values.length} onOpen={onOpen} />)}
                    </tr>
                </thead>
                <tbody>
                    {values.map((v) => {
                        const out = outputs.get(v.value) || {};
                        return (
                            <tr key={v.value}>
                                <SourceCell text={v.value} found={columns.map((c) => out[c.key])} />
                                {columns.map((c) => <td key={c.key} className={`${TD} text-[var(--text-primary)]`}>{result ? cellText(out[c.key]) : ''}</td>)}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            {!values.length ? <p className="px-2 py-2 text-xs text-[var(--text-tertiary)]">{t('studio_derive.no_samples', 'No values to try the rules on.')}</p> : null}
        </div>
    );
}
