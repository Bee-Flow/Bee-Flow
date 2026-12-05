/**
 * Where a task stands between its runs, read from what the server says about it: the web's own answers
 * (`utils/coworkTaskState.ts`, `api/coworkState.ts`, `startsByItself` of `components/cowork/coworkTaskStatus.ts`),
 * generated into ../mirror.
 */

export { endedByOwner, isMaking, isRunning } from '../mirror/coworkState';
export { dueFirstRun, dueOnce, oneOffRan, waitingForFirstRun, waitsForSteps } from '../mirror/coworkTaskState';
export { startsByItself } from '../mirror/coworkTaskStatus';
