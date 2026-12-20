/**
 * Stage administration is independent of permission to read executions.
 * These messages deliberately have no run data, names or authored links.
 */
export interface StageTarget {
    controllerId: string;
    solutionId: string;
    stage: 'uat' | 'prd';
}

export function sameStageTarget(expected: StageTarget, current: StageTarget | null) {
    return !!current && current.controllerId === expected.controllerId
        && current.solutionId === expected.solutionId && current.stage === expected.stage;
}

const titles: Record<string, string> = {
    onError: 'A stage automation needs attention',
    onSuccess: 'A stage automation finished',
    onApproval: 'A stage automation is waiting for a decision',
    digest: 'Stage automation activity',
};

export function stageNotice(target: StageTarget, event: string) {
    const title = titles[event] || titles.onError;
    const link = '/app/studio/solutions/' + encodeURIComponent(target.solutionId)
        + '?stage=' + encodeURIComponent(target.stage) + '&tab=settings';
    return { title, message: 'Check the stage settings in Bee Flow.', link, short: { text: title } };
}

// A stage has no personal Nextcloud account. Never borrow the controller's.
export const localBell = { get: async () => null };
