import { useTranslation } from '@/hooks/useTranslation';
import { FileText } from 'lucide-react';
import StepNodeBase from './StepNodeBase';
import { generateDocumentSummary } from '../nodeSummaries';
import { nodeDefaultLabel, nodeHelp, nodeTypeLabel } from '../nodeDefs';
import type { StepNodeProps } from './nodeProps';

export default function GenerateDocumentNode({ id, data }: StepNodeProps) {
    const { t } = useTranslation();
    const { step, runStep, issues, onAddAfter } = data;
    return (
        <StepNodeBase
            icon={<FileText size={14} />}
            typeLabel={nodeTypeLabel('generate_document', t)}
            help={nodeHelp('generate_document', t)}
            name={step.label || nodeDefaultLabel('generate_document', t)}
            sub={generateDocumentSummary(step, { t })}
            runStep={runStep}
            issues={issues}
            nodeId={id}
            onAddAfter={onAddAfter}
        />
    );
}
