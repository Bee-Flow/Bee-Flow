/**
 * The newest attached file of a mailbox connector (POST …/file-sample, server/appStudio/
 * mailboxSamples.mts) and the table the person makes from it: the answer's shape, the editable
 * draft of the proposed table, and the table that draft becomes. The type detection itself is the
 * server's (server/appStudio/columnTypeDetect.mts); this side only lets the person change it.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ModelField, ModelTable } from '../../tables/tablesManagerModel';
import { newTableId, uniqueTableKey } from '../../tables/tablesManagerModel';
import type { FileImportSetting } from './mailboxFileImport';

export type ColumnKind = 'whole' | 'decimal' | 'amount' | 'percent' | 'date' | 'datetime' | 'yesno' | 'email' | 'url' | 'longtext' | 'text' | 'choice';

interface FieldSpec {
    type: string;
    format?: string;
    display?: { decimals?: number; currency?: string };
    options?: string[];
}

interface SampleColumn {
    index: number;
    header: string;
    name: string;
    key: string;
    kind: ColumnKind;
    field: FieldSpec;
    samples?: string[];
    strays?: number;
    choiceOptions?: string[];
}

/** The row filter on the rows of the newest file, as the server ran it (server/appStudio/mailboxSampleFilter.mts). */
export type SampleFilter =
    | { text: string; read: number; kept: number; errors: number; failures?: Array<{ row: number; reason: string }> }
    | { text: string; problem: string };

interface FitColumn { column: string; field: string | null; fieldName: string | null; misfits: number }

/** The answer of …/file-sample. */
export interface FileSample {
    filesFound?: number;
    file?: { name: string; format: string; size: number } | null;
    message?: { subject?: string; from?: string; receivedAt?: string | null };
    problem?: { code: string; message: string };
    sheets?: string[];
    sheet?: string | null;
    headerRow?: number | null;
    detectedHeaderRow?: boolean;
    header?: string[];
    rows?: string[][];
    columns?: SampleColumn[];
    proposal?: { name: string; fields: Array<{ key: string; name: string } & FieldSpec>; columns: Record<string, string> };
    kinds?: Array<{ kind: ColumnKind; field: FieldSpec }>;
    fit?: FitColumn[];
    /** A column that is filled and different on every sampled row: a proposal for matching rows. */
    proposedKey?: { field: string; column: string };
    /** Whether the import log has this file as imported for this connector. */
    alreadyImported?: boolean;
    /** With a row filter: what it did to the rows read (`rows` are the ones it keeps), or why it cannot run. */
    filter?: SampleFilter;
}

/**
 * The field of the chosen table the sample's key proposal lands in: by the fit, by the import's own
 * column names, or by a field named like the column. Null when there is no table or no such field.
 */
export function proposedKeyField(sample: FileSample, table: { fields?: Array<{ key?: string; name?: string }> } | null, columns: Record<string, string> | undefined): string | null {
    const column = sample.proposedKey?.column;
    if (!column || !table) return null;
    const viaFit = (sample.fit || []).find((f) => f.column === column && f.field)?.field;
    if (viaFit) return viaFit;
    const viaSetting = Object.entries(columns || {}).find(([, c]) => c === column)?.[0];
    if (viaSetting) return viaSetting;
    const wanted = column.trim().toLowerCase();
    return (table.fields || []).find((f) => (f.name || f.key || '').trim().toLowerCase() === wanted)?.key || null;
}

/** One column of the table being made: whether it gets a field, its name and its kind. */
export interface DraftColumn { header: string; key: string; include: boolean; name: string; kind: ColumnKind; options?: string[]; currency?: string }
export interface TableDraft { name: string; columns: DraftColumn[] }

/** The editable draft of the table the sample proposes. */
export function draftFromSample(sample: FileSample): TableDraft {
    return {
        name: sample.proposal?.name || '',
        columns: (sample.columns || []).filter((c) => c.header).map((c) => ({
            header: c.header, key: c.key, include: true, name: c.name, kind: c.kind,
            ...(c.choiceOptions ? { options: c.choiceOptions } : {}),
            ...(c.field.display?.currency ? { currency: c.field.display.currency } : {}),
        })),
    };
}

/** The kinds a column may be given: every kind but choice, and choice where the column has options. */
export function kindsFor(column: DraftColumn, sample: FileSample): ColumnKind[] {
    return (sample.kinds || []).map((k) => k.kind).filter((k) => k !== 'choice' || !!column.options?.length);
}

/** What a kind is called on screen. */
export function kindLabel(kind: ColumnKind, t: TranslateFn): string {
    switch (kind) {
        case 'whole': return t('studio_mail_import.kind_whole', 'Whole number');
        case 'decimal': return t('studio_mail_import.kind_decimal', 'Decimal number');
        case 'amount': return t('studio_mail_import.kind_amount', 'Amount');
        case 'percent': return t('studio_mail_import.kind_percent', 'Percentage');
        case 'date': return t('studio_mail_import.kind_date', 'Date');
        case 'datetime': return t('studio_mail_import.kind_datetime', 'Date and time');
        case 'yesno': return t('studio_mail_import.kind_yesno', 'Yes / no');
        case 'email': return t('studio_mail_import.kind_email', 'E-mail address');
        case 'url': return t('studio_mail_import.kind_url', 'Web address');
        case 'longtext': return t('studio_mail_import.kind_longtext', 'Long text');
        case 'choice': return t('studio_mail_import.kind_choice', 'Choice');
        default: return t('studio_mail_import.kind_text', 'Text');
    }
}

function fieldIdOf(): string {
    // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- a local schema id for a new field, not a secret or a token
    return `fld_${Math.random().toString(16).slice(2, 8).padEnd(6, '0')}`;
}

/** The field one draft column becomes, from the server's field for its kind. */
function fieldOf(column: DraftColumn, sample: FileSample): ModelField {
    const spec = sample.kinds?.find((k) => k.kind === column.kind)?.field || { type: 'text' };
    const field: ModelField = { id: fieldIdOf(), key: column.key, name: column.name.trim() || column.header, type: spec.type };
    if (spec.format) field.format = spec.format;
    if (column.kind === 'amount') field.display = { currency: column.currency || spec.display?.currency || 'EUR' };
    else if (spec.display) field.display = { ...spec.display };
    if (column.kind === 'choice') field.options = [...(column.options || [])];
    return field;
}

/** The table the draft becomes, and the column mapping the import gets. */
export function tableFromDraft(draft: TableDraft, sample: FileSample, tables: ModelTable[]): { table: ModelTable; columns: Record<string, string> } {
    const kept = draft.columns.filter((c) => c.include);
    const name = draft.name.trim() || sample.proposal?.name || 'Imported rows';
    return {
        table: { id: newTableId(), key: uniqueTableKey(name, tables), name, fields: kept.map((c) => fieldOf(c, sample)) },
        columns: Object.fromEntries(kept.map((c) => [c.key, c.header])),
    };
}

/** The settings the file sample is asked with: the import being edited, and the target table's fields for the fit. */
export function sampleRequest(setting: FileImportSetting, table: ModelTable | null): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k of ['fileTypes', 'nameContains', 'sheet', 'headerRow', 'columns', 'fileNameField', 'rowFilter'] as const) {
        const v = setting[k];
        if (v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) out[k] = v;
    }
    const fields = (table?.fields || []).filter((f) => f.key && f.type).map((f) => ({
        key: String(f.key), type: String(f.type), ...(f.name ? { name: String(f.name) } : {}),
        ...(typeof f.format === 'string' ? { format: f.format } : {}),
    }));
    if (fields.length) out.fields = fields;
    return out;
}
