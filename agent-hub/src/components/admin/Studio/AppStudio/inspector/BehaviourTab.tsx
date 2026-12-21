import { Suspense } from 'react';
import Toggle from '@/components/shared/Toggle';
import useTranslation from '@/hooks/useTranslation';
import { lazy } from '@/utils/lazyWithReload';
import { useAdvancedMode } from '../editor/advancedMode';
import type { ActionsSectionProps } from './ActionsSection.types';
import type { AppDefinition, AppNode } from './appDefinition';
import BehaviourSummary from './BehaviourSummary';
import ReusableActions, { hasReusableActions } from './ReusableActions';
import ReportClickFields from './ReportClickFields';
import useEffectLookups from './useEffectLookups';

// Advanced mode only: loaded when that mode shows the editors.
const BehaviourAdvanced = lazy(() => import('./BehaviourAdvanced'));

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
    const [advanced, setAdvanced] = useAdvancedMode();
    const lookups = useEffectLookups(definition, appId);
    return (
        <>
            <ReportClickFields node={node} definition={definition} onCommit={onCommit} disabled={disabled} />
            <ReusableActions node={node} definition={definition} onCommit={onCommit} lookups={lookups} disabled={disabled} />
            <BehaviourSummary node={node} definition={definition} lookups={lookups} standalone={!advanced && !hasReusableActions(definition, node)} disabled={disabled} />
            <Toggle
                size="sm"
                label={t('studio_apps_effects.advanced_mode', 'Advanced mode')}
                description={t('studio_workspace.manual_steps', 'Edit actions and rules yourself throughout the editor.')}
                checked={advanced}
                onChange={setAdvanced}
                disabled={disabled}
            />
            {advanced ? (
                <Suspense fallback={null}>
                    <BehaviourAdvanced node={node} definition={definition} onCommit={onCommit} onTestActionResult={onTestActionResult} disabled={disabled} appId={appId} />
                </Suspense>
            ) : null}
        </>
    );
}
