// @typecheck
/**
 * Votes on multi-person approvals: a vote in the current stage of a stage
 * chain, a vote on a panel, and the notices that hand the turn on. When a
 * vote settles the approval it goes through finishCommittedDecision
 * (./approvalDecision.js). Called from decide in ./approvalService.js.
 */

'use strict';

const automationStore = require('../stores/automationStore');
const {
    deploymentRequesterId, hasStages, currentStage, isSeatedInStage, evaluateStage, seatIndexFor, evaluatePanel,
    mergeVoteAnswers, voteSummary, panelProgress, isFinalApprover,
} = require('./approvalRulebook');
const { outcome, userDisplayName, finishCommittedDecision } = require('./approvalDecision');
const { bestEffort } = require('../utils/bestEffort');

/** The next stage's reminder deadline, or undefined to leave the clock alone. */
function nextStageRemindAt(approval, stage) {
    const hours = Number(stage?.remindAfterHours);
    if (!Number.isFinite(hours) || hours < 1) return undefined;
    const { approvalClocks } = require('../core/automationRunner/approvalLifecycle');
    return approvalClocks({ remindAfterHours: hours, expiresAt: approval.expiresAt || null }).remindAt;
}

/**
 * Determine the available seat from the votes already committed in this
 * stage. A final sign-off has no seat index, but still requires its assignee.
 */
function findSeat(approval, stage, votes, viewer) {
    if (!stage && approval.stage === 'final') {
        return isFinalApprover(approval, viewer)
            ? { seatIndex: null }
            : { error: outcome(403, { error: 'The panel has decided — this approval is waiting for its final approver.' }) };
    }
    if (stage && !isSeatedInStage(stage, viewer)) {
        return { error: outcome(403, { error: `This approval is at "${stage.name}", which you are not an approver for.` }) };
    }
    const seatIndex = seatIndexFor(stage ? stage.approvers : approval.approvers, votes, viewer);
    if (seatIndex >= 0) return { seatIndex };
    const repeated = votes.some(v => v.voterId === viewer.userId);
    const target = stage ? `in "${stage.name}"` : 'on this approval';
    return { error: outcome(409, { error: repeated
        ? `You already voted ${target}.`
        : 'Your seat has already been decided by a colleague.' }) };
}

/** The next handover, if this stage is not the final one. */
function handover(approval, stage) {
    if (!stage) {
        if (approval.stage === 'final' || !(approval.finalApproverUserId || approval.finalApproverGroupId)) return null;
        return { change: { from: 'panel', to: 'final' }, next: null, decision: 'panel_approved', comment: null };
    }
    const { nextStageKey, stageByKey } = require('./approvalStages');
    const to = nextStageKey(approval.stages, stage.key);
    if (!to) return null;
    const next = stageByKey(approval.stages, to);
    if (!next) throw new Error('Approval stage missing');
    return {
        change: {
            from: stage.key, to, remindAt: nextStageRemindAt(approval, next),
            // Notices and expiry still read the panel columns.
            mirror: { approvers: next.approvers, rule: next.rule || 'all', quorum: next.quorum ?? null },
        },
        next, decision: 'stage_passed', comment: `${stage.name} → ${next.name || to}`,
    };
}

/** Vote and audit are inseparable. Return the committed work to announce. */
async function recordVote(tx, call, viewer, voterName) {
    const { approval, votes } = tx;
    const { decision, deciderId, trimmedReason, coercedAnswers, source } = call;
    const stage = hasStages(approval) ? currentStage(approval) : null;
    if (hasStages(approval) && !stage) return { error: outcome(409, { error: 'This approval has no stage waiting for a decision.' }) };
    const key = stage?.key || approval.stage || 'panel';
    const current = votes.filter(v => v.stage === key);
    const seat = findSeat(approval, stage, current, viewer);
    if (seat.error) return seat;
    const vote = await tx.castApprovalVote({
        stage: key, seatIndex: seat.seatIndex, voterId: deciderId, voterName, decision,
        reason: trimmedReason || null, answers: coercedAnswers,
    });
    if (!vote) return { error: outcome(409, { error: 'Someone beat you to this vote — refresh to see the current state.' }) };
    const audit = { runId: approval.runId, stepId: approval.stepId, decidedBy: deciderId, source };
    await tx.appendApprovalAudit({
        ...audit, decision: decision === 'approve' ? 'vote_approved' : 'vote_rejected',
        comment: trimmedReason || null, source: stage ? `${source}:${key}` : source,
    });
    const allVotes = [...votes, vote];
    const verdict = ballotResult(approval, stage, [...current, vote], decision);
    if (verdict === 'open') return { approval, votes: allVotes };
    const transition = verdict === 'passed' ? handover(approval, stage) : null;
    if (transition) {
        const advanced = await tx.advanceApprovalStage(transition.change);
        if (!advanced) throw new Error('Approval stage changed while recording the vote');
        await tx.appendApprovalAudit({ ...audit, decidedBy: null, decision: transition.decision, comment: transition.comment });
        return { approval: advanced, votes: allVotes, transition };
    }
    return settleVote(tx, call, { audit, verdict, voterName, votes: allVotes });
}

function ballotResult(approval, stage, votes, decision) {
    if (stage) return evaluateStage(stage, votes, deploymentRequesterId(approval));
    if (approval.stage === 'final') return decision === 'approve' ? 'passed' : 'rejected';
    return evaluatePanel(approval, votes);
}

async function settleVote(tx, call, { audit, verdict, voterName, votes }) {
    const passed = verdict === 'passed';
    const answers = passed ? mergeVoteAnswers(votes) : null;
    const status = passed ? 'approved' : 'rejected';
    const decided = await tx.decideApproval({
        status, decidedBy: call.deciderId, decidedByName: voterName,
        reason: call.trimmedReason || null, answers,
    });
    if (!decided) throw new Error('Approval closed while recording the vote');
    await tx.appendApprovalAudit({ ...audit, decision: status, comment: call.trimmedReason || null });
    return { decided, decision: passed ? 'approve' : 'reject', coercedAnswers: answers, votes };
}

/**
 * Group membership is read before acquiring the row. The transaction holds
 * no pool connection while loading users, sending cards or resuming a run.
 * @param {DecisionCall} call
 */
async function castVote(call) {
    const { approval, deciderId } = call;
    const { parseGroupIds } = require('../auth/orgMembership');
    const { isActiveAccount } = require('../auth/accountStatusGate');
    const user = await require('../stores/userStore').getUser(deciderId);
    if (!user || !isActiveAccount(user)) return outcome(403, { error: 'This account cannot vote.' });
    const viewer = { userId: deciderId, groupIds: parseGroupIds(user).map(String) };
    const result = await automationStore.withApprovalBallot(approval.id, approval.stage,
        tx => recordVote(tx, call, viewer, userDisplayName(user)));
    if (!result) return outcome(409, { error: 'This approval has changed. Refresh to see the current stage.' });
    if (result.error) return result.error;
    if (result.decided) {
        return finishCommittedDecision(result.decided, {
            ...call, decision: result.decision, coercedAnswers: result.coercedAnswers, votes: result.votes,
        });
    }
    const fresh = result.approval;
    if (result.transition) {
        const notify = result.transition.next ? notifyStageApprovers(fresh, result.transition.next) : notifyFinalApprover(fresh);
        await notify.catch(e => bestEffort('automation/approvalVotes:castVote', e));
    }
    const { stagePosition } = require('./approvalStages');
    return outcome(200, {
        accepted: true, decision: 'vote_recorded',
        approval: fresh, votes: result.votes.map(voteSummary), progress: panelProgress(fresh, result.votes),
        ...(result.transition ? { stage: fresh.stage } : stagePosition(fresh.stages, fresh.stage) || {}),
    });
}

/** "Your turn" — the incoming stage's people, and nobody else. */
async function notifyStageApprovers(approval, stage) {
    if (!stage) return;
    const { panelRecipientIds } = require('../core/automationRunner/approvalLifecycle');
    const { notifyApproval, automationForApproval } = require('./approvalNotify');
    const { stagePosition } = require('./approvalStages');
    const pos = stagePosition(approval.stages, stage.key);
    const where = pos ? ` (step ${pos.index} of ${pos.total})` : '';
    // A hand-over IS a fresh request — this stage's people have not been asked
    // before — so it goes out on every channel the policy names, card included.
    await notifyApproval({
        approval,
        automation: await automationForApproval(approval),
        // Four-eyes: the deploy's requester is never asked to decide it.
        recipientIds: (await panelRecipientIds(stage.approvers))
            .filter(id => id !== deploymentRequesterId(approval)),
        category: 'heads_up',
        title: `🔔 Your approval is needed: ${stage.name}`,
        message: `${approval.prompt || 'An approval'}${where}${stage.description ? ` — ${stage.description}` : ''}`,
    }).catch((e) => bestEffort('automation/approvalVotes:notifyStageApprovers', e));
}

/**
 * The final approver's "it is your turn" bell — person, or group capped.
 * @param {Approval} approval
 */
async function notifyFinalApprover(approval) {
    const recipients = new Set();
    if (approval.finalApproverUserId) recipients.add(approval.finalApproverUserId);
    else if (approval.finalApproverGroupId) {
        const { groupMemberIds } = require('../core/automationRunner/approvalLifecycle');
        for (const id of (await groupMemberIds(approval.finalApproverGroupId)).ids) recipients.add(id);
    }
    // The final approver has not been asked before — a fresh request, card on.
    const { notifyApproval, automationForApproval } = require('./approvalNotify');
    await notifyApproval({
        approval,
        automation: await automationForApproval(approval),
        recipientIds: [...recipients],
        category: 'heads_up',
        title: `🖋️ Final sign-off needed: ${approval.automationTitle || 'approval'}`,
        message: `${approval.prompt || 'An approval'} — the panel approved; your decision is the final word.`,
    }).catch((e) => bestEffort('automation/approvalVotes:notifyFinalApprover', e));
}

module.exports = { castVote, nextStageRemindAt };

/** @typedef {import('./approvalRulebook').Approval} Approval */

/** @typedef {import('./approvalDecision').DecisionCall} DecisionCall */
