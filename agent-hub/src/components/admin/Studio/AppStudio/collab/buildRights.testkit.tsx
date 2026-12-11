import type { ReactElement, ReactNode } from 'react';
import { BuildRightsContext } from './buildRights';
import type { WithRights } from './buildRights';

/** A builder of the app, as the server answers one without its table of rights. */
const BUILDER: WithRights = { buildRole: 'builder' };

/** The panel as a builder sees it inside the editor (the shell provides the rights). */
export function asBuilder(ui: ReactNode, who: WithRights = BUILDER): ReactElement {
    return <BuildRightsContext.Provider value={who}>{ui}</BuildRightsContext.Provider>;
}
