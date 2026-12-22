import type { ChartMapping } from '../../bi/ChartDataPanel';
import type { PickSpec } from '../../runtime/resolveBinding.types';
import type { AppDefinition, AppNode, FormFieldRef } from '../appDefinition';
import type { DatasetGroup, DatasetAggregate } from '../../bi/useDatasets';
import type { LucideIcon } from 'lucide-react';
import type { ConnectorParamDecl } from '../../bi/useConnectors';
import type { AppTable } from '../../bi/useAppTables';

/** What the query builder hands back after saving a view. */
export interface BuiltView {
    datasetId: string;
    chart?: ChartMapping | null;
}

/**
 * Every field the binding editor reads or writes, across the kinds listed in the
 * header. A stored binding is loose data, so each reader below checks the shape it
 * needs (Array.isArray, typeof) before it uses a field.
 */
export interface BindingDraft {
    kind: string;
    value?: unknown;
    expr?: string;
    tableId?: string;
    datasetId?: string | null;
    connectorId?: string | null;
    actionId?: string | null;
    path?: string;
    filter?: unknown;
    match?: 'all' | 'any';
    search?: { value?: string | { kind: string; expr?: string }; fields?: string[] };
    sort?: unknown;
    /** Up to three `{ field, dir }` entries; replaces `sort` when present. */
    orderBy?: unknown;
    /** record / records: `[{ field: <relation field>, pick?, as? }]`, the linked record of each row. */
    expand?: unknown;
    /** record / records: the columns to load (all when absent). */
    fields?: unknown;
    limit?: number;
    groupBy?: Array<DatasetGroup | null>;
    aggregates?: Array<DatasetAggregate | null>;
    pick?: PickSpec | null;
    params?: Record<string, unknown>;
    /** measures: the data model's measures (a key, or { measure, variant?, share?, ignore?, as? }), and what they are split by. */
    measures?: unknown[];
    by?: unknown[];
    filters?: unknown[];
}

export interface SourceCardProps {
    choice: { kind: string; icon: LucideIcon; title: string; blurb: string };
    onPick: (kind: string) => void;
    disabled: boolean;
}

export interface SourceChooserProps {
    onPick: (kind: string) => void;
    onCancel: (() => void) | null;
    disabled: boolean;
}

export interface CompactSourceChooserProps extends SourceChooserProps {
    label?: string | null;
}

export interface TableNameProps {
    appId: string | null;
    tableId: string;
}

export interface DatasetNameProps {
    appId: string | null;
    datasetId: string;
}

export interface ConnectorNameProps {
    appId: string | null;
    connectorId: string;
}

export interface NamedProps {
    appId: string | null;
    kind: string;
    id: string;
}

export interface SourceSentenceProps {
    binding: BindingDraft;
    appId: string | null;
}

export interface SourceSummaryProps {
    binding: BindingDraft;
    appId: string | null;
    onChangeClick: () => void;
    disabled: boolean;
}

/**
 * A count or a total, optionally split by a column.
 *
 * The "A count or total" card committed an `aggregate` binding and then nothing
 * rendered — no editor, and a summary sentence that called it "values typed in
 * here". So picking it was a dead end you could not even see you were in.
 *
 * The vocabulary (which functions, which date buckets) comes from QueryBuilder,
 * which already speaks it, rather than a second list that drifts.
 */
export interface AggregateBindingProps {
    binding: BindingDraft;
    onChange: (next: BindingDraft) => void;
    appId: string | null;
    disabled: boolean;
    definition: AppDefinition;
    node: AppNode | null;
    singleValue?: boolean;
}

export interface TableBindingProps {
    binding: BindingDraft;
    onChange: (next: BindingDraft) => void;
    appId: string | null;
    disabled: boolean;
    definition: AppDefinition;
    node: AppNode | null;
    singleValue?: boolean;
    /** Only these tables are offered (a code component's shape); every table when absent. */
    offerTable?: (table: AppTable) => boolean;
    /** What to say when the app has tables but `offerTable` allows none of them. */
    noneFit?: string;
    /**
     * A plain read (a code component's query): filter, search, one sort field and a limit. No
     * "match any", no second sort level, no related fields, no single row: its reader keeps none.
     */
    plainRead?: boolean;
    /** A keyset page always reads multiple rows in ID order, from one local table. */
    paged?: boolean;
}

/**
 * Which ONE value a tile takes out of a view's answer table. Written as
 * `pick: { row, column }` on the binding; without it the tile would show the
 * whole answer instead of a single number.
 */
export interface PickValueFieldProps {
    pick?: PickSpec | null;
    columns: string[];
    onChange: (next: PickSpec) => void;
    disabled: boolean;
}

export interface DatasetBindingProps {
    binding: BindingDraft;
    onChange: (next: BindingDraft) => void;
    onBuild: ((built: { datasetId: string }) => void) | null;
    appId: string | null;
    componentType: string;
    singleValue: boolean;
    disabled: boolean;
    /** For the formula fields of a view's parameters. */
    definition?: AppDefinition;
    node?: AppNode | null;
}

export interface ConnectorParamFieldProps {
    param: ConnectorParamDecl;
    value: unknown;
    onChange: (next: unknown) => void;
    definition: AppDefinition;
    node: AppNode | null;
    disabled: boolean;
}

export interface ConnectorBindingProps {
    binding: BindingDraft;
    onChange: (next: BindingDraft) => void;
    appId: string | null;
    definition: AppDefinition;
    node: AppNode | null;
    disabled: boolean;
}

/** @param {import('./BindingField.types').BindingFieldProps} props */

export interface BindingFieldProps {
    label?: string | null;
    value?: unknown;
    onChange: (next: BindingDraft) => void;
    onBuild?: ((built: { datasetId: string }) => void) | null;
    definition: AppDefinition;
    node?: AppNode | null;
    componentType?: string;
    hint?: string | undefined;
    formFields?: FormFieldRef[];
    placeholder?: string | null;
    singleValue?: boolean;
    disabled?: boolean;
    /**
     * Offer the sources as one select instead of a card each. For a list of
     * many bindings (a document's placeholders), where four cards per field
     * made the panel thousands of pixels tall.
     */
    compact?: boolean;
}
