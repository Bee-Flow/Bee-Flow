import type { AppAction, AppDefinition, AppNode, FormFieldRef } from '../inspector/appDefinition';
import type { GraphNode, GraphEdge } from './stepGraph';

export interface FlowBodyProps {
    action: AppAction | null | undefined;
    onChange: (next: AppAction) => void;
    definition: AppDefinition;
    node?: AppNode | null;
    disabled?: boolean;
    formFields?: FormFieldRef[];
    /** The action being edited (a call_action step cannot pick it). */
    actionId?: string | null;
}

export type FlowGraph = { nodes: GraphNode[]; edges: GraphEdge[] };

export interface StepPaletteProps {
    onPick: (kind: string) => void;
    onCancel: () => void;
}
