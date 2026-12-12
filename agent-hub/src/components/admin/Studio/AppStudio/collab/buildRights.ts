// What the person may do in the editor of an app, from the server's one decision table
// (server: appStudio/buildRights.mts, answered as `rights` by GET /api/studio-apps/:id and
// GET /:id/draft). The editor hides or marks the owner's parts from it; the server refuses them
// anyway (`owner_only`). The owner holds every right; an app read without `rights` is the owner's.
//
// The editor shell provides the app it is open on (BuildRightsContext); a panel deep inside it asks
// `useMayDo(right)` instead of having the app passed down. Outside the shell (a panel on its own,
// in a test) nothing is provided and the person is the owner, as an app read without `rights` is.

import { createContext, useContext } from 'react';

/** The rights the editor reads; the server's table may hold more. */
export type BuildRight =
    | 'settings' | 'versions' | 'restore' | 'run_log' | 'publish' | 'public_pages' | 'triggers'
    | 'ai_builder' | 'tests_run' | 'policy' | 'code_write' | 'data_manage' | 'roles' | 'builders' | 'delete'
    | 'sources' | 'decide_changes';

export interface WithRights { buildRole?: 'owner' | 'builder' | null; rights?: unknown }

/** Whether the person holds this right on the app. A builder without the server's answer holds none of the owner's. */
export function mayDo(app: WithRights | null | undefined, right: BuildRight): boolean {
    const rights = app?.rights && typeof app.rights === 'object' ? app.rights as Record<string, unknown> : null;
    if (rights && typeof rights[right] === 'boolean') return rights[right] as boolean;
    return app?.buildRole !== 'builder';
}

/** The app the editor is open on, as far as its rights go (provided by editor/AppEditorShell). */
export const BuildRightsContext = createContext<WithRights | null>(null);

/** Whether the person in this editor holds the right (the owner, outside an editor). */
export function useMayDo(right: BuildRight): boolean {
    return mayDo(useContext(BuildRightsContext), right);
}
