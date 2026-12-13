import { WorkQueue } from '@/appCode/ui/operations/WorkQueue';
import type { QueueFilter, WorkItem } from '@/appCode/ui/operations/queueModel';
import { withPager } from '../pagedSource';
import type { NodeProps } from './appNode.types';
import { IdentifierWarning, readNotice, text, tone, useOperationSource, type Row, type SourceProps } from './operationSource';

interface QueueProps extends SourceProps {
    detailKey?: string;
    descriptionKey?: string;
    statusKey?: string;
    doneValue?: string;
    priorityKey?: string;
    assigneeKey?: string;
    dueKey?: string;
    toneKey?: string;
    actionLabel?: string;
    initialFilter?: QueueFilter;
}

function readTask(row: Row, id: string, p: QueueProps): WorkItem {
    const status = text(row, p.statusKey ?? 'status');
    return {
        id, title: text(row, p.titleKey || 'title') || '—', status, done: status === (p.doneValue || 'done'),
        priority: text(row, p.priorityKey ?? 'priority'), assignee: text(row, p.assigneeKey ?? 'assignee'),
        due: text(row, p.dueKey ?? 'due'), detail: text(row, p.detailKey ?? 'detail'),
        description: text(row, p.descriptionKey ?? 'description'), tone: tone(row, p.toneKey ?? 'tone'),
    };
}

export default function AppWorkQueue({ node }: NodeProps<QueueProps>) {
    const { common, paged, rows, invalid, active, change, format } = useOperationSource(node);
    const props = node.props || {};
    const onAction = active && node.onChange ? (id: string) => change(node.onChange, id, { value: props.doneValue || 'done' }) : undefined;
    return withPager(paged, readNotice(paged.result) || (
        <><IdentifierWarning invalid={invalid} />
        <WorkQueue {...common} items={Array.from(rows, ([id, row]) => readTask(row, id, props))}
            timeZone={format?.timeZone} initialFilter={props.initialFilter} actionLabel={props.actionLabel} onAction={onAction} /></>
    ));
}
