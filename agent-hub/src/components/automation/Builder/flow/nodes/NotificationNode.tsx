import { useTranslation } from '@/hooks/useTranslation';
import { Bell } from 'lucide-react';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase, { NodeChip, ForEachBadge } from './StepNodeBase';
import { humanizeTemplate } from '../displayHelpers';
import { CHANNEL_LABELS } from '../../notificationDefaults';
import type { NodeStep, StepNodeProps } from './nodeProps';

export default function NotificationNode({ id, data }: StepNodeProps<NodeStep & { body?: string }>) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter, stepLabelById } = data;
    // The chip used to read the raw key — a node whose only badge said
    // "notification" told the author nothing about where the message lands
    // (BFSF-350).
    const channels = (Array.isArray(step.channels) && step.channels.length ? step.channels : ['notification'])
        .map((c: string) => (CHANNEL_LABELS as Record<string, string>)[c] || c);
    const title = step.title || '';
    const bodyText = step.body || '';
    const friendlyTitle = humanizeTemplate(title, stepLabelById);
    const friendlyBody = humanizeTemplate(bodyText, stepLabelById);

    const badges = (
        <>
            <ForEachBadge step={step} />
            {channels.slice(0, 2).map(c => <NodeChip key={c} title={channels.join(', ')}>{c}</NodeChip>)}
        </>
    );

    return (
        <StepNodeBase
            icon={<Bell size={14} />}
            typeLabel={nodeTypeLabel('notification', t)}
            help={nodeHelp('notification', t)}
            // The step's own name first: the title is a TEMPLATE for the
            // message ("Order {{…}}"), which made the card read like the
            // message instead of saying what the step is. A label that is
            // still the type's default gives way to the title.
            name={(step.label && step.label !== nodeDefaultLabel('notification', t) && step.label !== nodeDefaultLabel('notification') ? step.label : null)
                || friendlyTitle || step.label || nodeDefaultLabel('notification', t)}
            sub={friendlyBody || { muted: t('automation_canvas.no_message_yet', 'no message yet') }}
            subTitle={bodyText || undefined}
            badges={badges}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
