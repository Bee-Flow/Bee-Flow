import useTranslation from '@/hooks/useTranslation';
import type { Tone } from '@/appCode/ui/operations/shared';
import { useAppFormat } from '../appFormat';
import { useRuntime } from '../RuntimeContext';
import { usePagedSource, type Paging } from '../pagedSource';
import { walkPath } from '../resolveBinding';
import type { BindingInput, ResolveResult } from '../resolveBinding.types';
import { ErrorText, SkeletonLines } from '../uiBits';
import type { NodeProps } from './appNode.types';

export interface SourceProps {
    source?: BindingInput;
    idKey?: string;
    titleKey?: string;
    pagination?: string;
}
export type Row = Record<string, unknown>;

export function text(row: Row, key?: string | null) {
    const value = key ? walkPath(row, key) : null;
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

const tones: Tone[] = ['blue', 'red', 'teal', 'amber', 'violet', 'neutral'];
export function tone(row: Row, key?: string): Tone | undefined {
    const value = text(row, key);
    return tones.find(t => t === value);
}

function validRow(item: unknown): item is Row {
    return !!item && typeof item === 'object' && !Array.isArray(item);
}

export function records(source: unknown, key = 'id') {
    const rows = new Map<string, Row>();
    if (!Array.isArray(source)) return { rows, invalid: false };
    const repeated = new Set<string>();
    for (const raw of source) {
        if (!validRow(raw)) continue;
        const id = text(raw, key);
        if (!id || repeated.has(id)) continue;
        if (rows.has(id)) {
            repeated.add(id);
            rows.delete(id);
        } else rows.set(id, raw);
    }
    return { rows, invalid: rows.size !== source.length };
}

export function incomplete(paging: Paging | null) {
    return !!paging && (paging.canNext || paging.failed || paging.loading || (paging.total !== null && paging.shown < paging.total));
}

export function readNotice(read: ResolveResult) {
    if (read.error) return <ErrorText error={read.error} errorCode={read.errorCode} />;
    if (read.isLoading) return <SkeletonLines lines={4} />;
    return null;
}

export function IdentifierWarning({ invalid }: { invalid: boolean }) {
    const { t } = useTranslation();
    return invalid ? <p className="p-3 text-xs text-[var(--text-secondary)]" role="status">
        {t('studio_operations.mapped_warning', 'Rows need a unique ID. Some rows could not be displayed.')}
    </p> : null;
}

export function useOperationSource<P extends SourceProps>(node: NodeProps<P>['node'], source = node.props?.source) {
    const { mode, runAction, actionState } = useRuntime();
    const format = useAppFormat();
    const { t, locale } = useTranslation();
    const props = node.props;
    const paged = usePagedSource(node.type, source, props?.pagination);
    const { rows, invalid } = records(paged.result.value, props?.idKey);
    const busy = [node.onRowClick, node.onChange, node.onCardMove, node.onClick].some(id => !!id && actionState?.[id]?.status === 'running');
    const active = mode === 'run' && !node.disabled;
    async function send(action: string | undefined, formValues: Row, item?: Row) {
        if (!active || !action || busy) return false;
        let success = false;
        await runAction(action, { item, formValues, value: formValues.value, onSettled: ok => { success = ok; } });
        return success;
    }
    const onOpen = active && node.onRowClick ? (id: string) => {
        const item = rows.get(id);
        if (item) void send(node.onRowClick, item, item);
    } : undefined;
    function change(action: string | undefined, id: string, values: Row) {
        const item = rows.get(id);
        return item ? send(action, { ...values, item }, item) : false;
    }
    const common = { translate: t, locale: format?.language || locale, busy, onOpen, partial: incomplete(paged.paging) || invalid };
    return { common, paged, rows, active, change, send, format, invalid };
}
