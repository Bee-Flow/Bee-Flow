import type { OrbView } from './CoworkTaskOrb';

/** The parts of the assignment Bee opens that the page also shows as tabs. */
export type TaskTab = 'result' | 'settings' | 'steps' | 'people' | 'history';

/** The views of Bee that show how the assignment stands: while something is on the go they show that instead. */
const STANDING: ReadonlySet<OrbView> = new Set<OrbView>(['overview', 'review', 'edit', 'test']);

/** Reading an older result meanwhile stays possible; without one there is only what is on the go. */
export const isOrbShowing = (view: OrbView, hasResult: boolean): boolean => STANDING.has(view) || (view === 'result' && !hasResult);
