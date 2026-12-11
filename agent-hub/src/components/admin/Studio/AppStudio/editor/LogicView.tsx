import { useState } from 'react';
import type { ReactNode } from 'react';
import SegmentedControl from '@/components/shared/SegmentedControl';
import useTranslation from '@/hooks/useTranslation';
import RunsView from '../runs/RunsView';

type Tab = 'logic' | 'runs';

/**
 * The Logic view with its two tabs: the logic table (LogicaTab, unchanged) and the app's Runs
 * (the run log). "Open the action in Logic" from a run switches back.
 */
interface LogicViewProps {
    appId: string;
    actionIds: string[];
    logic: ReactNode;
    /** The run log alone, with no Logic tab: "Run history" while Advanced mode is off. */
    runsOnly?: boolean;
    /** From a run to its action: with Advanced mode off this turns it on and opens Logic. */
    onOpenLogic?: () => void;
    /** The actions by the words a person knows them by, for the run log. */
    actionWords?: Record<string, string>;
}

export default function LogicView({ appId, actionIds, logic, runsOnly = false, onOpenLogic, actionWords }: LogicViewProps) {
    const { t } = useTranslation();
    const [tab, setTab] = useState<Tab>('logic');
    if (runsOnly) {
        return (
            <div className="flex min-h-0 flex-1 flex-col">
                <RunsView appId={appId} actionIds={actionIds} onOpenLogic={onOpenLogic ?? (() => {})} actionWords={actionWords} />
            </div>
        );
    }
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="px-4 pt-3">
                <SegmentedControl<Tab>
                    value={tab}
                    onChange={setTab}
                    size="sm"
                    ariaLabel={t('studio_apps_runs.tabs.label', 'Logic or runs')}
                    options={[
                        { value: 'logic', label: t('studio_apps_runs.tabs.logic', 'Logic') },
                        { value: 'runs', label: t('studio_apps_runs.tabs.runs', 'Runs') },
                    ]}
                />
            </div>
            {tab === 'logic' ? logic : <RunsView appId={appId} actionIds={actionIds} onOpenLogic={() => setTab('logic')} actionWords={actionWords} />}
        </div>
    );
}
