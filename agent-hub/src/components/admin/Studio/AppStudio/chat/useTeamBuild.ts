/**
 * "Team": several AI agents build the app at the same time, led by a coordinator. It is a choice
 * of who builds. Model selection and approval settings stay independent.
 *
 *   Guide me / Plan first                 the coordinator asks its questions, writes the plan,
 *                                         and the team starts after the person's OK
 *   Edit app                              the coordinator plans and the team starts at once
 *   Just advise                           no team: the assistant answers and leaves the app as
 *                                         it is, so the entry is not used while this mode is chosen
 *
 * The entry is offered only where the server says team builds are on for this app (the saved
 * session says so, hooks/useAppBuilderStream `teamEnabled`). The choice is kept per app.
 */
import { useCallback, useMemo, useState } from 'react';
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

export interface TeamOption {
    id: 'team';
    label: string;
    description: string;
    selected: boolean;
    disabled: boolean;
    onSelect: () => void;
}

export interface TeamChoice {
    /** The run of this turn is a team's: Team is offered, chosen, and the work mode builds. */
    active: boolean;
    /** The Team control is absent where team builds are unavailable. */
    option: TeamOption | null;
}

/** Decide once for both the controls and the outgoing request. */
export function useTeamOption({ offered, chosen, workMode, onChoose }: { offered: boolean; chosen: boolean; workMode: string; onChoose: (on: boolean) => void }): TeamChoice {
    const { t } = useTranslation();
    const usable = teamTakesMode(workMode);
    const active = offered && chosen && usable;
    const option = useMemo<TeamOption | null>(() => (offered ? {
        id: 'team',
        label: t('studio_team.team', 'Team'),
        description: usable
            ? t('studio_team.team_hint', 'Several agents build at once, led by a coordinator')
            : t('studio_team.team_unused', 'Not used with “Just advise”: the assistant answers by itself'),
        selected: active,
        disabled: !usable,
        // Changing collaborators leaves the selected model untouched.
        onSelect: () => onChoose(!chosen),
    } : null), [offered, usable, active, chosen, onChoose, t]);
    return { active, option };
}
