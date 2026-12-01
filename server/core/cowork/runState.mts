/**
 * Is a Cowork item on the go? The one answer, for every place that asks: its last status says so, or a run of it is
 * still open. Between the two writes that close a run only one of them does, and the run is over only when neither does.
 */

export interface RunState { lastStatus?: string | null; currentRunStartedAt?: string | null }

export const isRunning = (item: RunState): boolean => item.lastStatus === 'running' || !!item.currentRunStartedAt;
