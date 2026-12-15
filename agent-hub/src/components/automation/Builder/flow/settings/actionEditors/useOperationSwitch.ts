import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useBuilderConfirm } from '@/components/automation/Builder/BuilderConfirmContext';
import { isEmptyBinding } from '@/components/automation/Builder/mapping/partitionInputs';
import { humanizeToolName } from '../../displayHelpers';
import type { StepEditorProps } from '../collectionEditors.types';
import type { IntegrationAction } from './integrationActionFields';

type Options = Pick<StepEditorProps, 'draft' | 'set'> & {
    stepId: string;
    currentTool?: string;
    action: IntegrationAction | null;
    siblings: IntegrationAction[];
};

// Only carry an input into another operation if that operation declares it.
// A tool with no schema is not a reason to pass it arbitrary prior values.
function switchInputs(inputs: Record<string, unknown>, from: IntegrationAction | null, to: IntegrationAction) {
    const before = from?.inputSchema?.properties || {};
    const after = to.inputSchema?.properties || {};
    const removed: string[] = [];
    const kept = Object.entries(inputs).filter(([key, value]) => {
        const type = before[key]?.type;
        const target = after[key]?.type;
        const matches = !type || !target || [type].flat().some(t => [target].flat().includes(t));
        if (Object.hasOwn(after, key) && matches) return true;
        if (!isEmptyBinding(value)) removed.push(before[key]?.title || key);
        return false;
    });
    return { kept: Object.fromEntries(kept), removed };
}

export function useOperationSwitch({ stepId, currentTool, action, siblings, draft, set }: Options) {
    const { t } = useTranslation();
    const confirm = useBuilderConfirm();
    const revision = useRef(0);
    // A late click cannot replace newer edits or resurrect a withdrawn choice.
    useLayoutEffect(() => () => { revision.current++; }, [stepId, currentTool, action, siblings, draft.inputs]);

    return async (name: string) => {
        const next = siblings.find(a => a.name === name);
        if (!next || name === currentTool) return;
        const change = ++revision.current;
        const label = next.label || humanizeToolName(name);
        const { kept, removed } = switchInputs(draft.inputs || {}, action, next);
        if (removed.length && !await confirm({
            title: t('automations.integration_action_fields.switch_title', 'Switch to “{action}”?', { action: label }),
            description: t('automations.integration_action_fields.switch_body', 'Switching will remove {fields} from this step. Check later steps that use this result.', { fields: removed.join(', ') }),
            confirmLabel: t('automations.integration_action_fields.switch_confirm', 'Switch action'),
            destructive: true,
        })) return;
        if (revision.current !== change) return;
        set('tool', name);
        set('label', label);
        set('inputs', kept);
        if (next.sideEffect != null) set('sideEffect', next.sideEffect);
    };
}
