import { useMemo } from 'react';
import useModelTierSelection from '@/hooks/useModelTierSelection';
import type { AppBuilderSendOptions } from '@/hooks/useAppBuilderStream';
import { useTeamChoice, useTeamOption } from './useTeamBuild';
import { planModeFor, useAppWorkModePrefs } from './appWorkModes';

/** Model, intent and collaborators can change independently. Host-driven
 * playbooks keep their pinned tier and do not inherit an app's Team choice. */
export function useBuildPreferences(appId: string, forcedTier: string | null, teamEnabled: boolean) {
    const { modelTiers, selectedTier, setSelectedTier } = useModelTierSelection({
        storageKey: 'appBuilderTier', taskType: 'automation',
    });
    const prefs = useAppWorkModePrefs();
    const { workMode, alwaysPlanLarge } = prefs;
    const [chosen, onChoose] = useTeamChoice(appId);
    const team = useTeamOption({ offered: teamEnabled && !forcedTier, chosen, workMode, onChoose });
    const modeOptions = useMemo<AppBuilderSendOptions>(
        () => (forcedTier ? {} : { workMode, planMode: planModeFor(workMode, alwaysPlanLarge), ...(team.active ? { team: true } : {}) }),
        [forcedTier, workMode, alwaysPlanLarge, team.active],
    );
    return {
        ...prefs, modelTiers, tierForSend: forcedTier || selectedTier || 'auto',
        pickTier: setSelectedTier, team, modeOptions,
    };
}
