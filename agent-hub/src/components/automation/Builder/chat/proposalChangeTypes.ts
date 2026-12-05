/** What a staged proposal changes, step by step and field by field. */
import type { FlowStep } from '../flow/types';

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
