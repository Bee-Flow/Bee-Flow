import { Suspense } from 'react';
import { lazy } from '@/utils/lazyWithReload';
import { useAdvancedMode } from '../editor/advancedMode';
import type { ActionsSectionProps } from './ActionsSection.types';
import type { AppDefinition, AppNode } from './appDefinition';
import BehaviourSummary from './BehaviourSummary';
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
    const [advanced] = useAdvancedMode();
    const lookups = useEffectLookups(definition, appId);
    return (
        <>
            <ReportClickFields node={node} definition={definition} onCommit={onCommit} disabled={disabled} />
            <BehaviourSummary node={node} definition={definition} lookups={lookups} standalone={!advanced} disabled={disabled} />
            {advanced ? (
                <Suspense fallback={null}>
                    <BehaviourAdvanced node={node} definition={definition} onCommit={onCommit} onTestActionResult={onTestActionResult} disabled={disabled} appId={appId} />
                </Suspense>
            ) : null}
        </>
    );
}
