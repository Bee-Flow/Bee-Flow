import { randomUUID } from 'node:crypto';

// The form routes and queue tests share an in-memory run admission model.
// Contention, rollback and token checks run against PostgreSQL separately.
type Work = { kind: 'submit' | 'resume'; claimId: string; isTest?: boolean };
type Session = {
    pendingWork?: Work | null; pendingAttempts?: number; leaseUntil?: number | null; runId?: string | null;
};
type Run = { id: string; status?: string };
type Claim = { requestHash: string; claimId: string };
type Scope = { token: string; visitorId: string; sessionId: string; nonce: string; csrf: string };
type State = {
    receipts: Map<string, { claimId: string | null; proof: string | null; sessionId?: string }>;
    uploads: Map<string, { claimedAt: string | null }>;
    sessions: Map<string, Session>;
    runs: Map<string, Run>;
    touched: number;
    persistenceError?: Error;
};
type Options = {
    formLease: { sessionId: string; claimId: string };
    claimFormPage?: boolean;
};

export function reserve(row: Session | undefined, work: Work, leaseMs: number) {
    if (!row || row.pendingWork) return false;
    Object.assign(row, { pendingWork: structuredClone(work), pendingAttempts: 0, leaseUntil: Date.now() + leaseMs });
    return true;
}

export function clear(row: Session | undefined, claimId: string) {
    if (row?.pendingWork?.claimId === claimId) Object.assign(row, { pendingWork: null, pendingAttempts: 0, leaseUntil: null });
}

export function recover<T extends Session>(row: T) {
    if (!row.pendingWork) throw new Error('Expected a pending form');
    row.pendingAttempts = (row.pendingAttempts || 0) + 1;
    row.leaseUntil = Date.now() + 120_000;
    row.pendingWork.claimId = randomUUID();
    return { ...row };
}

export function linkedRun<T extends Run>(state: Pick<State, 'sessions' | 'runs'>, run: T, opts: Options, parentId: string | null = null) {
    const { sessionId, claimId } = opts.formLease;
    const row = state.sessions.get(sessionId);
    if (row?.pendingWork?.claimId !== claimId) return null;
    if (!run?.id || run.status === 'cancelled') return run;
    row.runId = run.id;
    if (parentId && opts.claimFormPage) {
        const parent = state.runs.get(parentId);
        if (!parent) throw new Error('Missing parent run');
        Object.assign(parent, {
            status: 'success', awaitingStepId: null, finishedAt: new Date().toISOString(),
            summary: `Continued from the form — see run ${run.id}`,
        });
        clear(row, claimId);
    }
    return run;
}

export function receiptsFor(state: State) {
    return {
        async reserveFormReceipt({ token, visitorId, sessionId, nonce, csrf }: Scope) {
            const requestHash = JSON.stringify([token, visitorId, sessionId, nonce]);
            const proof = /^[a-f0-9]{48}$/.test(nonce) ? csrf : null;
            const row = state.receipts.get(requestHash);
            if (row?.claimId) return { state: 'busy' };
            if (row) return { state: 'received', sessionId: proof && proof === row.proof ? row.sessionId : null };
            const claimId = randomUUID();
            state.receipts.set(requestHash, { proof, claimId });
            return { state: 'new', receipt: { requestHash, claimId } };
        },
        async releaseFormReceipt({ requestHash, claimId }: Claim) {
            if (state.receipts.get(requestHash)?.claimId === claimId) state.receipts.delete(requestHash);
        },
        async setFormSessionPending(id: string, work: Work, leaseMs: number, { receipt, uploadIds }: { receipt?: Claim; uploadIds?: string[] }) {
            if (state.persistenceError) throw state.persistenceError;
            if (!reserve(state.sessions.get(id), work, leaseMs)) return false;
            if (work.kind === 'submit' && !work.isTest) state.touched += 1;
            for (const uploadId of uploadIds || []) {
                const upload = state.uploads.get(uploadId);
                if (!upload) throw new Error('Missing form upload');
                upload.claimedAt = new Date().toISOString();
            }
            if (receipt) {
                const row = state.receipts.get(receipt.requestHash);
                if (!row || row.claimId !== receipt.claimId) throw new Error('Missing form receipt');
                Object.assign(row, { claimId: null, sessionId: id });
            }
            return true;
        },
    };
}
