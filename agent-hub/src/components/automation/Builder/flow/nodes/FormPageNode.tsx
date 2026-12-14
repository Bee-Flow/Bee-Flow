import { durationLabel } from '../timeSummary';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { ClipboardList, CheckCircle2, Clock } from 'lucide-react';
import { nodeHelp, nodeTypeLabel } from '../nodeDefs';
import StepNodeBase, { NodeChip } from './StepNodeBase';
import type { StepNodeProps } from './nodeProps';

/** 900 → "15 min", 3600 → "1 hour", 604800 → "7 days". */
function humanWait(seconds: number | string | undefined, t: TranslateFn): string {
    const s = Number(seconds) || 3600;
    if (s < 60 || s % 60) return durationLabel(s, 'seconds', t);
    if (s % 3600) return `${s / 60} min`;
    return s % 86400 ? durationLabel(s / 3600, 'hours', t) : durationLabel(s / 86400, 'days', t);
}

/**
 * A further page of the automation's public form, shown on the SAME /f/<token>
 * URL the visitor is already on.
 *
 *   input  — the run PAUSES here until the visitor answers. Worth showing the
 *            wait window on the canvas: it is the only step whose duration is
 *            bounded by a person rather than by the automation.
 *   ending — the closing page (typically a summary). It does not pause.
 */
export default function FormPageNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    const isEnding = step.mode === 'ending';
    const fields = Array.isArray(step.form?.fields) ? step.form.fields : [];
    const title = step.form?.title || (isEnding ? t('automation_canvas.form_ending', 'All done') : t('automation_canvas.form_page', 'Form page'));
    const sub = isEnding ? title : `${title} · ${fields.length === 1 ? t('automation_canvas.one_question', '1 question') : t('automation_canvas.questions', '{n} questions', { n: fields.length })}`;

    const badges = isEnding ? null : (
        <NodeChip title={t('automation_canvas.form_wait', 'The automation waits up to {time} for the visitor to answer.', { time: humanWait(step.waitSeconds, t) })}>
            <Clock size={10} />
        </NodeChip>
    );

    return (
        <StepNodeBase
            icon={isEnding ? <CheckCircle2 size={14} /> : <ClipboardList size={14} />}
            typeLabel={nodeTypeLabel('form_page', t)}
            help={nodeHelp('form_page', t)}
            name={step.label || (isEnding ? t('automation_canvas.form_closing', 'Closing page') : t('automation_canvas.form_next', 'Ask for more info'))}
            sub={sub}
            badges={badges}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
