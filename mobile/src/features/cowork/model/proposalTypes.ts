/** The shapes of GET /api/cowork/:id/proposals the phone reads (server usecases/coworkProposals.mts). */

export interface ProposalText {
    before: string;
    after: string;
}

export interface ProposalChange {
    id: string;
    title: string;
    change: 'added' | 'changed' | 'removed';
    text: ProposalText[];
}

export interface ProposalReplay {
    same: number;
    differs: number;
    partial: number;
}

export interface CoworkProposal {
    id: string;
    kind: 'repair' | 'fixed_step';
    reasonCode: string;
    stepTitle: string | null;
    status: 'open' | 'approved' | 'dismissed' | 'stale';
    fingerprint: string;
    decidedAt: string | null;
    changes: ProposalChange[];
    widens: string[];
    replay: ProposalReplay | null;
    undoVersion: number | null;
    /** A change its owner asked for, while open: every step as it will be once approved. */
    steps: { id: string; title: string }[];
}
