import AccordionSection from '@/components/automation/Builder/flow/AccordionSection';
import useTranslation from '@/hooks/useTranslation';
import { useAdvancedMode } from '../editor/advancedMode';
import ActionsSection from './ActionsSection';
import type { ActionsSectionProps } from './ActionsSection.types';
import type { AppDefinition, AppNode } from './appDefinition';
import BehaviourSummary from './BehaviourSummary';
import LogicSection from './logic/LogicSection';
import StudioScopeProvider from './logic/StudioScopeProvider';
import { TYPE_EVENT_LISTS } from './styleKnobMeta';
import useEffectLookups from './useEffectLookups';

interface BehaviourTabProps {
    node: AppNode;
    definition: AppDefinition;
    onCommit: (definition: AppDefinition) => void;
    onTestActionResult?: ActionsSectionProps['onTestActionResult'];
    disabled: boolean;
    appId: string | null;
}

/**
 * The inspector's Behaviour tab. Everyone sees what the component does in plain sentences; the
 * step-by-step editors (Actions, Logic) are Advanced mode, below the same summary.
 */
export default function BehaviourTab({ node, definition, onCommit, onTestActionResult, disabled, appId }: BehaviourTabProps) {
    const { t } = useTranslation();
    const [advanced] = useAdvancedMode();
    const lookups = useEffectLookups(definition, appId);
    return (
        <>
            <BehaviourSummary node={node} definition={definition} lookups={lookups} standalone={!advanced} disabled={disabled} />
            {advanced ? (
                <>
                        {TYPE_EVENT_LISTS[node.type]?.length ? (
                            <AccordionSection stepType={`appstudio.${node.type}`} sectionKey="actions" title={t('app_studio.inspector.actions', 'Actions')} defaultOpen>
                                {/* Actions hold formulas too — navigate params, an AI step's
                                    source — and this section had no scope around it, so
                                    every picker inside it came up empty. */}
                                <StudioScopeProvider definition={definition} node={node}>
                                    <ActionsSection
                                        node={node}
                                        definition={definition}
                                        onCommit={onCommit}
                                        onTestActionResult={onTestActionResult}
                                        disabled={disabled}
                                        // Needed to NAME this app in an automation made
                                        // from here (trigger.appRef) and in the link
                                        // that opens one. Absent = no back-pointer,
                                        // never a guessed one.
                                        appId={appId}
                                    />
                                </StudioScopeProvider>
                            </AccordionSection>
                        ) : (
                            /* A type with no events is not "missing" its actions —
                               it has none to have. Saying so beats an empty tab
                               that reads as a loading failure. */
                            <p className="text-[11px] text-[var(--text-secondary)]">
                                {t('app_studio.inspector.no_events', 'This component has nothing to react to — it shows information rather than taking input.')}
                            </p>
                        )}

                        <AccordionSection stepType={`appstudio.${node.type}`} sectionKey="logic" title={t('app_studio.inspector.logic', 'Logic')}>
                            <LogicSection node={node} definition={definition} onCommit={onCommit} disabled={disabled} />
                        </AccordionSection>
                </>
            ) : null}
        </>
    );
}
