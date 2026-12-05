/**
 * What the review cards do — the web's Builder/useBuilderReview.ts: Apply or
 * Discard a proposal and reject a plan, each recorded on the server first
 * (POST /builder/session/:id/review) so the assistant's next turn hears what
 * the person chose; a refusal shows the server's sentence and dismisses
 * nothing.
 *
 * Apply refuses a proposal staged on another draft than the one on screen,
 * puts back every field the person unticked, and swaps the definition in as
 * one undo entry (autosaved like any edit). When the proposal creates tables
 * the server makes them on Apply and answers with the definition that points
 * at them; those tables outlive an Undo, and the toast says so.
 */

import { useState } from 'react';

import { ApiError } from '@/core/api/client';
import { useTranslation } from '@/core/i18n';
import { postBuilderReview, type FlowProposal, type ReviewAction, type ReviewResult } from '@/features/flow-editor/api';
import { deepEqual } from '@/features/flow-editor/formState';
import { useUpdateFlowMeta, type BuilderStream, type FlowDraft } from '@/features/flow-editor/hooks';
import { isBlankDefinition } from '@/features/flow-editor/model';
import { useToast } from '@/shared/ui';

import { hasPendingDatatableRefs, reviewedProposal } from './proposalModel';

export interface BuilderReviewActions {
    applying: boolean;
    applyProposal: (excluded: Set<string>) => Promise<void>;
    discardProposal: () => Promise<void>;
    rejectPlan: () => Promise<void>;
}

const EMPTY_RESULT: ReviewResult = { definition: null, createdDatatables: [], keptDatatables: [] };

/** The proposal was staged on the draft on screen (two blank drafts count as the same). */
function stagedOnScreen(current: unknown, base: unknown): boolean {
    return deepEqual(current, base) || (isBlankDefinition(current) && isBlankDefinition(base));
}

export function useBuilderReview(draft: FlowDraft, ai: BuilderStream): BuilderReviewActions {
    const t = useTranslation();
    const { toast } = useToast();
    const [applying, setApplying] = useState(false);
    const meta = useUpdateFlowMeta(draft.key);

    const clearReview = async (action: ReviewAction, revisionId: string | null): Promise<ReviewResult | null> => {
        const automationId = draft.store.getState().automationId;
        let result = EMPTY_RESULT;
        if (automationId && revisionId) {
            try {
                result = await postBuilderReview(automationId, action, revisionId);
            } catch (err) {
                toast(err instanceof ApiError && err.message ? err.message : t('automations.assistant.review_changed', 'The saved review has changed. Reload the latest revision.'), 'error');
                return null;
            }
        }
        ai.patchReview(action === 'rejectPlan' ? { plan: null } : { proposal: null });
        if (result.keptDatatables.length) {
            toast(t('automations.assistant.tables_kept', 'Already created and kept in Studio → Datatables: {names}', { names: result.keptDatatables.map((k) => k.name).join(', ') }));
        }
        return result;
    };

    const appliedToast = (created: { name: string }[]) => {
        if (!created.length) return toast(t('automations.assistant.applied', 'Proposal applied. Undo reverts the flow changes.'), 'success');
        const names = created.map((c) => `"${c.name}"`).join(', ');
        toast(created.length > 1
            ? t('automations.assistant.applied_tables_plural', 'Proposal applied and tables {names} created. Undo reverts the flow changes; the tables stay in Studio → Datatables.', { names })
            : t('automations.assistant.applied_tables', 'Proposal applied and table {names} created. Undo reverts the flow changes; the table stays in Studio → Datatables.', { names }), 'success');
    };

    const saveMeta = (proposal: FlowProposal) => {
        if (proposal.title || proposal.description != null) {
            meta.mutate({ title: proposal.title || draft.automation?.title || undefined, description: proposal.description || '' });
        }
    };

    const applyProposal = async (excluded: Set<string>) => {
        const proposal = ai.review.proposal;
        if (!proposal?.definition || ai.streaming || applying) return;
        if (!stagedOnScreen(draft.store.getState().definition, proposal.baseDefinition)) {
            toast(t('automations.assistant.stale_proposal', 'The flow has changed since this proposal. Ask the assistant for an updated proposal.'), 'error');
            return;
        }
        setApplying(true);
        let result: ReviewResult | null;
        try {
            result = await clearReview('applyProposal', proposal.id);
        } finally {
            setApplying(false);
        }
        if (!result) return;
        const definition = reviewedProposal({ definition: result.definition ?? proposal.definition, baseDefinition: proposal.baseDefinition }, excluded);
        if (hasPendingDatatableRefs(definition)) {
            toast(t('automations.assistant.apply_failed', 'The proposal could not be applied. Nothing was changed.'), 'error');
            return;
        }
        draft.store.getState().replaceDefinition(definition);
        saveMeta(proposal);
        appliedToast(result.createdDatatables);
    };

    return {
        applying,
        applyProposal,
        discardProposal: async () => {
            await clearReview('discardProposal', ai.review.proposal?.id ?? null);
        },
        rejectPlan: async () => {
            await clearReview('rejectPlan', ai.review.plan?.id ?? null);
        },
    };
}
