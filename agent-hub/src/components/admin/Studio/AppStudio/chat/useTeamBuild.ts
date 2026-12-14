/**
 * "Team": several AI agents build the app at the same time, led by a coordinator. It is a choice
 * of WHO builds, in the composer's picker of how much thinking goes into the work (below the
 * depths, set apart by a divider), and it is separate from HOW to work: the work mode keeps its
 * meaning with a team.
 *
 *   Describe it / Ask, plan, then build   the coordinator asks its questions, writes the plan,
 *                                         and the team starts after the person's OK
 *   Change it right away                  the coordinator plans and the team starts at once
 *   Just advise                           no team: the assistant answers and leaves the app as
 *                                         it is, so the entry is not used while this mode is chosen
 *
 * The entry is offered only where the server says team builds are on for this app (the saved
 * session says so, hooks/useAppBuilderStream `teamEnabled`). The choice is kept per app.
 */
import { Users } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import type { ExtraTierOption } from '@/components/licensing/ModelTierSelector';
import useTranslation from '@/hooks/useTranslation';
import scopedStorage from '@/utils/scopedStorage';

const TEAM_KEY = 'appBuilderTeam';

/** Whether the person chose Team for this app, kept per app. */
export function useTeamChoice(appId: string): [boolean, (on: boolean) => void] {
    const storageKey = `${TEAM_KEY}:${appId}`;
    const [chosen, setChosen] = useState<boolean>(() => scopedStorage.getItem(storageKey) === 'true');
    const choose = useCallback((on: boolean) => {
        setChosen(on);
        if (on) scopedStorage.setItem(storageKey, 'true');
        else scopedStorage.removeItem(storageKey);
    }, [storageKey]);
    return [chosen, choose];
}

/** A team builds in every work mode but "Just advise", which builds nothing. */
const teamTakesMode = (workMode: string): boolean => workMode !== 'discuss';

export interface TeamChoice {
    /** The run of this turn is a team's: Team is offered, chosen, and the work mode builds. */
    active: boolean;
    /** The entry for the picker; null where no team is on offer. */
    option: ExtraTierOption | null;
}

/** The Team entry of the composer's picker and whether a turn sent now is a team's. */
export function useTeamOption({ offered, chosen, workMode, onChoose }: { offered: boolean; chosen: boolean; workMode: string; onChoose: (on: boolean) => void }): TeamChoice {
    const { t } = useTranslation();
    const usable = teamTakesMode(workMode);
    const active = offered && chosen && usable;
    const option = useMemo<ExtraTierOption | null>(() => (offered ? {
        id: 'team',
        Icon: Users,
        label: t('studio_team.team', 'Team'),
        description: usable
            ? t('studio_team.team_hint', 'Several agents build at once, led by a coordinator')
            : t('studio_team.team_unused', 'Not used with “Just advise”: the assistant answers by itself'),
        selected: active,
        disabled: !usable,
        // Choosing it again goes back to the assistant by itself, also where no depth is on offer to pick instead.
        onSelect: () => onChoose(!chosen),
    } : null), [offered, usable, active, chosen, onChoose, t]);
    return { active, option };
}
