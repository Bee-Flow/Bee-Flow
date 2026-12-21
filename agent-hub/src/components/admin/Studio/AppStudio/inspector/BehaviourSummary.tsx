import useTranslation from '@/hooks/useTranslation';
import nodeLogicSummary, { eventText } from '../editor/nodeLogicSummary';
import type { AppDefinition, AppNode } from './appDefinition';
import { buildChangePrompt } from './describeEffect';
import EventSentence from './EventSentence';
import { nodeLabel, nodeTypeLabel } from './nodeLabel';
import { TYPE_EVENT_LISTS } from './styleKnobMeta';
import type { EffectLookups } from './useEffectLookups';

export interface BehaviourSummaryProps {
    node: AppNode;
    definition: AppDefinition;
    lookups: EffectLookups;
    /** Without Advanced mode this is the whole Behaviour tab, so it also says when there is nothing to show. */
    standalone: boolean;
    disabled?: boolean;
}

/**
 * The Behaviour tab in plain words: for each event of the component the sentence of what happens and
 * "Change with AI", then the rules (when it shows, when it can be used, what it checks) as lines.
 */
export default function BehaviourSummary({ node, definition, lookups, standalone, disabled = false }: BehaviourSummaryProps) {
    const { t } = useTranslation();
    const events = TYPE_EVENT_LISTS[node.type] || [];
    const rules = nodeLogicSummary(node, definition, lookups.titleFor, t).filter((mark) => mark.kind !== 'action');
    const type = nodeTypeLabel(node, t, definition).toLowerCase();
    const label = nodeLabel(node, t, definition);
    if (!events.length && !rules.length) {
        return standalone ? (
            <p className="text-[11px] text-[var(--text-secondary)]">
                {t('app_studio.inspector.no_events', 'This component has nothing to react to — it shows information rather than taking input.')}
            </p>
        ) : null;
    }
    return (
        <div className="flex flex-col gap-4" data-testid="behaviour-summary">
            {events.map((event) => (
                <EventSentence
                    key={event}
                    heading={node.type === 'chart' && event === 'onRowClick' ? t('studio_reports.behaviour.when_point_clicked', 'When a bar or point is clicked') : eventText(t, event)}
                    actionIds={node[event]}
                    definition={definition}
                    lookups={lookups}
                    disabled={disabled}
                    context={{ nodeId: node.id, event }}
                    buildPrompt={(current) => buildChangePrompt(t, { type, label, nodeId: node.id, event }, current)}
                />
            ))}
            {rules.length ? (
                <ul className="flex flex-col gap-1 border-t border-[var(--border-default)] pt-3 text-xs text-[var(--text-secondary)]" aria-label={t('studio_apps_effects.rules_title', 'Rules on this component')}>
                    {rules.map((mark) => <li key={mark.key}>{mark.text}</li>)}
                </ul>
            ) : null}
        </div>
    );
}
