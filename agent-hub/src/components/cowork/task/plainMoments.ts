/** What the advanced view's Overview (./CoworkTaskView.tsx) says of the moment an assignment is at, so nothing is there twice. */
import type { TaskMoment } from './taskMoment';
import type { Facts } from './useTaskFacts';

/** Moments whose line and next step are on a card or a preview on the page already: the advanced view does not say them twice. */
const ON_A_CARD: ReadonlySet<TaskMoment['kind']> = new Set<TaskMoment['kind']>(['stale', 'making', 'changing', 'testing', 'running', 'starting', 'stopping', 'change_ready', 'approve', 'first_test', 'sign_in', 'send', 'review', 'setup', 'fix', 'repair', 'colleague', 'result', 'scheduled', 'pending']);

/** What is on a card is told there. A failed test is, when its card is there: not twice, with two pairs of buttons. */
export const onACard = (kind: TaskMoment['kind'], { cards }: Facts): boolean =>
    ON_A_CARD.has(kind) || (kind === 'test_failed' && cards.some((card) => card.problem === 'tried_failed'));

/** The latest result stands under the line already; what a failed run did is on another tab. */
export const resultBelow = (action: TaskMoment['more'][number], { kind }: TaskMoment): boolean => action.do === 'open' && action.view === 'result' && kind !== 'failed';
