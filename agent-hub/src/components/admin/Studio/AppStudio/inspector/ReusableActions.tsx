import useTranslation from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';
import { visualNodeName } from '../editor/visualIdentity';
import { isObject } from '../state/actionSteps';
import { acceptsAction, codeEvents } from '../state/codeWiring';
import { updateNodeProps } from '../state/definitionOps';
import ActionPicker from './ActionPicker';
import type { AppDefinition, AppNode } from './appDefinition';
import { actionOptions } from './actionLabels';
import EventSentence from './EventSentence';
import { labelOf } from './panels/CodeComponentInputs';
import { SelectField } from './panels/kit';
import type { EffectLookups } from './useEffectLookups';

interface Props {
    node: AppNode;
    definition: AppDefinition;
    onCommit: (next: AppDefinition) => void;
    disabled: boolean;
    lookups: EffectLookups;
}

export function hasReusableActions(definition: AppDefinition, node: AppNode) {
    return !!visualNodeName(definition, node) && codeEvents(definition, node).length > 0;
}

/** Use the same picker as grids. Create and link in one edit, without changing sibling bindings. */
function EventPicker({ node, definition, onCommit, disabled, event, decl, ...rest }: Omit<Props, 'lookups'> & {
    event: string; decl: Record<string, unknown>; value?: string; events: Record<string, unknown>;
}) {
    const { t } = useTranslation();
    const label = labelOf(decl, event);
    const ariaLabel = t('studio_apps_block.event_action', 'Action for the event {name}', { name: label });
    const pick = (id: string, next = definition) => {
        if (disabled || (id && !acceptsAction(next.actions, decl, id))) return;
        const events = { ...rest.events };
        if (id) events[event] = id;
        else delete events[event];
        onCommit(updateNodeProps(next, node.id, { events }));
    };
    if (decl.returns !== true && !decl.inputShape) return (
        <ActionPicker ariaLabel={ariaLabel} node={node} definition={definition} value={rest.value}
            onPick={pick} onEditDefinition={onCommit} disabled={disabled} />
    );
    // A standard new action cannot supply a declared type. Offer compatible actions.
    const options = actionOptions(definition, null, t).filter(item => acceptsAction(definition.actions, decl, item.id));
    return (
        <SelectField ariaLabel={ariaLabel} value={rest.value ?? ''} disabled={disabled} onChange={id => pick(id)}
            options={[{ value: '', label: t('studio_code.wire_none_action', 'No action') }, ...options.map(item => ({ value: item.id, label: item.label }))]}
            hint={!rest.value ? t('studio_visual.connect_action', 'Choose an action with matching inputs and results, or ask the assistant to create one.') : undefined} />
    );
}

/** Declared events are available immediately, including those with no action yet. */
export default function ReusableActions({ node, definition, onCommit, disabled, lookups }: Props) {
    const { t } = useTranslation();
    const canEdit = useMayDo('code_write');
    const component = visualNodeName(definition, node, t);
    if (!component) return null;
    const events = isObject(node.props?.events) ? node.props.events : {};
    return codeEvents(definition, node).map(([event, decl]) => {
        const name = labelOf(decl, event);
        const value = typeof events[event] === 'string' ? events[event] : undefined;
        return (
            <div key={event} className="flex flex-col gap-2">
                <EventSentence heading={t('studio_logic.named_event', 'On “{name}”', { name })}
                    actionIds={value} definition={definition} lookups={lookups} disabled={disabled || !canEdit}
                    context={{ nodeId: node.id, event }}
                    buildPrompt={() => t('studio_component_ui.event_prompt', 'When “{name}” happens in “{component}”, I want to ', { name, component })} />
                <EventPicker {...{ node, definition, onCommit, event, decl, value, events }} disabled={disabled || !canEdit} />
            </div>
        );
    });
}
