/**
 * One writer at a time on an app's conversation and its parts: while a team run holds an app
 * (stores/studioApp/teamRunLease.mts), the assistant's own turn on that app is refused with a
 * sentence, before its stream opens.
 *
 *   const busy = await teamRunBusy(appId);
 *   if (busy) return res.status(409).json(busy);
 *
 * Where team builds are off on the installation this asks the database nothing and answers null:
 * the assistant's own turn is then exactly what it was.
 */

import { teamBuildSwitch } from '../../../../appStudio/teamBuildPolicy.mts';
import { makeTeamRunLease } from '../../../../stores/studioApp/teamRunLease.mts';
import { appDb, platformReady } from '../../../../stores/studioApp/platformStores.mts';

export const TEAM_RUN_ACTIVE = Object.freeze({
    error: 'Several agents are building this app right now. Wait until that run has ended, or stop it.',
    code: 'team_run_active',
});

/** The refusal for a turn on an app a team run holds, or null. A lease that cannot be read refuses nothing. */
export async function teamRunBusy(appId: unknown, holder: (appId: string) => Promise<string | null> = defaultHolder): Promise<typeof TEAM_RUN_ACTIVE | null> {
    if (typeof appId !== 'string' || !appId || !teamBuildSwitch.installationOn()) return null;
    try {
        return (await holder(appId)) ? TEAM_RUN_ACTIVE : null;
    } catch {
        return null;
    }
}

function defaultHolder(appId: string): Promise<string | null> {
    return makeTeamRunLease(appDb, { ready: platformReady }).holder(appId);
}
