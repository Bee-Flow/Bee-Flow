'use strict';

/**
 * The unit tests of the rulebook run their existing in-memory store under
 * the same serial ordering as withApprovalBallot. The PostgreSQL test uses
 * the real row lock, commit and rollback.
 */
function testBallot(store) {
    let tail = Promise.resolve();
    return (id, stage, cast) => {
        const result = tail.then(async () => {
            const approval = await store.getApproval(id);
            if (approval.status !== 'pending' || approval.stage !== stage) return null;
            return cast({
                approval, votes: await store.getApprovalVotes(id),
                castApprovalVote: data => store.castApprovalVote({ ...data, approvalId: id }),
                advanceApprovalStage: options => store.advanceApprovalStage(id, options),
                decideApproval: options => store.decideApproval(id, options),
                appendApprovalAudit: event => store.appendApprovalAudit({ ...event, approvalId: id }),
            });
        });
        tail = result.then(() => {});
        return result;
    };
}

module.exports = { testBallot };
