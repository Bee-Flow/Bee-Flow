import FilterRowsEditor from '../bi/FilterRowsEditor';
import { relationFilterFields } from '../bi/relationRead';
import useAppTables, { fieldsForTable } from '../bi/useAppTables';
import type { MeasuresBindingDraft } from './measuresModel';

/** The operators the measure compiler reads (core/dataEngine/measures/measureFilters.mts). */
const MEASURE_FILTER_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull', 'isNotNull'] as const;

/**
 * "Only rows where": the filter of a measures source. The fields are those of the table the first
 * measure counts (and of the tables it links to, "Customer › Region"), so a person picks a field
 * by its name; the filter is written as `filters` of the binding, as the server reads it.
 */
export default function MeasureFilters({ appId, binding, table, onChange, disabled }: {
    appId: string | null;
    binding: MeasuresBindingDraft;
    /** The table (id or key) of the first measure of the source; none: nothing to filter. */
    table: string | undefined;
    onChange: (next: MeasuresBindingDraft) => void;
    disabled: boolean;
}) {
    const { tables } = useAppTables(appId);
    if (!table) return null;
    const fields = [...fieldsForTable(tables, table), ...relationFilterFields(tables, table)];
    if (fields.length === 0) return null;
    const filters = Array.isArray(binding.filters) ? binding.filters as never[] : [];
    return (
        <div className="flex flex-col gap-1.5" data-testid="measure-filters">
            <FilterRowsEditor
                fields={fields}
                filters={filters}
                onChange={(next) => onChange({ ...binding, filters: next.length ? next : undefined } as MeasuresBindingDraft)}
                allowGroups={false}
                onlyOps={MEASURE_FILTER_OPS}
                disabled={disabled}
            />
        </div>
    );
}
