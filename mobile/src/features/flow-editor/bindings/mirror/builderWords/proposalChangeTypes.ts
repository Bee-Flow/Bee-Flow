// GENERATED from agent-hub/src/components/automation/Builder/chat/proposalChangeTypes.ts by scripts/gen-shared-mirror.mjs — do not edit
/** What a staged proposal changes, step by step and field by field. */
import type { FlowStep } from '@/features/flow-editor/model';

export interface ProposalChange {
    id: string;
    scope: string;
    kind: 'added' | 'changed' | 'removed';
    label: string | undefined;
    before?: FlowStep;
    after?: FlowStep;
}

export interface FieldChange {
    path: string[];
    before: unknown;
    after: unknown;
}
