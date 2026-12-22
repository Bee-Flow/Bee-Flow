import { useState } from 'react';
import { toast } from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { TypeErrorEntry } from './ownData/OwnDataList';
import type { ReviewAction } from './parts/ShieldPolicyReview';
import type useOrgShield from './useOrgShield';

type Shield = ReturnType<typeof useOrgShield>;

export function useShieldReviewState(shield: Shield, t: TranslateFn, onSaved?: () => void) {
    const [review, setReview] = useState<ReviewAction | null>(null);
    const [typeErrors, setTypeErrors] = useState<TypeErrorEntry[]>([]);

    async function apply() {
        const result = await shield.save(review === 'discard');
        if (!shield.isCurrent()) return;
        setReview(null);
        setTypeErrors((result.typeErrors || []) as TypeErrorEntry[]);
        if (!result.ok) {
            if (!result.conflict) toast.error(result.error || t('shield_management.save_failed', 'Could not save settings. Try again.'));
            return;
        }
        if (result.clamped?.length || result.termErrors?.length || result.typeErrors?.length || result.partialFailures?.length) {
            toast.info(t('admin.guard_saved_with_notes', 'Saved, with notes. See the message below.'));
        }
        onSaved?.();
    }

    return { review, setReview, typeErrors, apply };
}
