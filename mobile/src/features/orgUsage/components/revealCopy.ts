/** The words of the two name-reveal banners (Adoption people, Quality lists), with the web's keys. */

import type { TranslateFn } from '@/core/i18n';

import type { RevealCopy } from './RevealBanner';
import { formatDateRange, formatRevealTime } from '../model/format';
import { deriveRangeParams, type RangePreset } from '../model/range';

/** The period the audit row records, in words. */
export function scopeLabel(range: RangePreset, t: TranslateFn, group?: string): string {
    const { startDate, endDate } = deriveRangeParams(range);
    const period = startDate && endDate ? formatDateRange(startDate, endDate) : t('org.quality_scope_all', 'all time');
    return group ? `${period} · ${group}` : period;
}

export function adoptionRevealCopy(t: TranslateFn, revealedAt: number | null, scope: string): RevealCopy {
    return {
        hiddenTitle: t('adoption.people_hidden_title', 'Names are hidden'),
        hiddenDetail: t('adoption.people_hidden_detail', 'Each row is a stable pseudonym. Revealing names is recorded in the access audit log with your name, the time and the filter in use.'),
        revealLabel: t('adoption.people_reveal', 'Reveal names'),
        revealingLabel: t('adoption.people_revealing', 'Revealing…'),
        shownTitle: t('adoption.people_revealed_title', 'Names shown · recorded in the access audit log'),
        shownDetail: t('adoption.people_revealed_detail', 'Entry “usage_adoption_people_revealed” · you · {time} · {scope}. Names stay visible until you leave this page.', {
            time: formatRevealTime(revealedAt),
            scope,
        }),
        hideLabel: t('adoption.people_hide', 'Hide names'),
        failedTitle: t('adoption.people_audit_failed_title', 'Names not revealed'),
        failedMessage: t('adoption.people_audit_failed', 'The access audit log could not record the reveal, so nothing is shown. Try again later.'),
        backLabel: t('adoption.people_back', 'Back to pseudonyms'),
    };
}

export function qualityRevealCopy(t: TranslateFn, revealedAt: number | null, scope: string): RevealCopy {
    return {
        hiddenTitle: t('org.quality_people_hidden_title', 'Names are hidden'),
        hiddenDetail: t('org.quality_people_hidden_detail', 'Each person is a stable pseudonym, the same one the Adoption tab uses. Revealing names is recorded in the access audit log with your name, the time and the period in use.'),
        revealLabel: t('org.quality_people_reveal', 'Reveal names'),
        revealingLabel: t('org.quality_people_revealing', 'Revealing…'),
        shownTitle: t('org.quality_people_revealed_title', 'Names shown · recorded in the access audit log'),
        shownDetail: t('org.quality_people_revealed_detail', 'Entry “usage_quality_people_revealed” · you · {time} · {scope}. Names stay visible until you leave this page.', {
            time: formatRevealTime(revealedAt),
            scope,
        }),
        hideLabel: t('org.quality_people_hide', 'Hide names'),
        failedTitle: t('org.quality_people_audit_failed_title', 'Names not revealed'),
        failedMessage: t('org.quality_people_audit_failed', 'The access audit log could not record the reveal, so nothing is shown. Try again later.'),
        backLabel: t('org.quality_people_back', 'Back to pseudonyms'),
    };
}
