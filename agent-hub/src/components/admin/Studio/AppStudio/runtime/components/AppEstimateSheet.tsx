import { EstimateSheet } from '@/appCode/ui/operations/EstimateSheet';
import type { EstimateLine, EstimateChange } from '@/appCode/ui/operations/estimateModel';
import { numberOf } from '@/appCode/ui/operations/shared';
import { withPager } from '../pagedSource';
import type { NodeProps } from './appNode.types';
import { IdentifierWarning, readNotice, text, useOperationSource, type Row, type SourceProps } from './operationSource';

interface EstimateProps extends SourceProps {
    groupKey?: string;
    subgroupKey?: string;
    unitKey?: string;
    quantityKey?: string;
    unitCostKey?: string;
    hourlyRateKey?: string;
    hoursPerUnitKey?: string;
}

function readLine(row: Row, id: string, p: EstimateProps): EstimateLine {
    return {
        id, title: text(row, p.titleKey || 'title') || '—', unit: text(row, p.unitKey ?? 'unit'),
        group: text(row, p.groupKey ?? 'group'), subgroup: text(row, p.subgroupKey ?? 'subgroup'),
        quantity: numberOf(text(row, p.quantityKey || 'quantity')), unitCost: numberOf(text(row, p.unitCostKey || 'unitCost')),
        ...(p.hoursPerUnitKey || p.hourlyRateKey ? {
            hoursPerUnit: numberOf(text(row, p.hoursPerUnitKey)), hourlyRate: numberOf(text(row, p.hourlyRateKey)),
        } : {}),
    };
}

export default function AppEstimateSheet({ node }: NodeProps<EstimateProps>) {
    const { common, paged, rows, invalid, active, change, format } = useOperationSource(node);
    const onChange = active && node.onChange ? ({ id, ...values }: EstimateChange) =>
        change(node.onChange, id, { ...values, value: values.quantity }) : undefined;
    return withPager(paged, readNotice(paged.result) || (
        <><IdentifierWarning invalid={invalid} />
        <EstimateSheet {...common} currency={format?.currency} onChange={onChange}
            lines={Array.from(rows, ([id, row]) => readLine(row, id, node.props || {}))} /></>
    ));
}
