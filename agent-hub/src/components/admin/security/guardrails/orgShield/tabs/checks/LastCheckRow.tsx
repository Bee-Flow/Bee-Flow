import { useId } from 'react';
import ChoiceCards from '@/components/shared/ChoiceCards';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Checkbox } from '@/ui/fields';
import ToggleCard from '../../parts/ToggleCard';
import type { ChecksFields, TranslateFn } from './checksTypes';

/**
 * Step 4's own switch, and — while it is on — what it does when it finds
 * something and whether it also shows up when it finds nothing.
 *
 * The description stays mode-neutral: "the person sees what will be sent" is
 * true for Ask, not for Hide it or Do not send, and the modes sit right under
 * it once the check is on.
 */
export function LastCheckRow({ f, readOnly, t }: { f: ChecksFields; readOnly: boolean; t: TranslateFn }) {
    const scopeId = useId();
    const reviewId = useId();
    return (
        <ToggleCard
            title={t('privacy_compliance.dlp_title', 'Check before sending')}
            description={t('privacy_compliance.dlp_body', 'This replaces the default check for text in Direct Chat and agent chats. Choose how to handle personal data before sending.')}
            checked={f.dlpEnabled}
            onChange={f.setDlpEnabled}
            disabled={readOnly}
        >
            {f.dlpEnabled && (
                <div className="flex flex-col gap-3">
                    <label htmlFor={scopeId} className="flex items-start gap-2.5 cursor-pointer">
                        <Checkbox
                            id={scopeId}
                            checked={f.dlpScope === 'all'}
                            onChange={e => f.setDlpScope(e.target.checked ? 'all' : 'external')}
                            disabled={readOnly}
                        />
                        <span>
                            <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>
                                {t('privacy_compliance.include_internal', 'Include internal AI models')}
                            </span>
                            <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {t('privacy_compliance.scope_explanation', 'When off, only messages to external models are checked. Text sent to internal models skips this scan.')}
                            </span>
                        </span>
                    </label>
                    <ChoiceCards
                        appearance="radio"
                        value={f.dlpMode}
                        onChange={f.setDlpMode}
                        disabled={readOnly}
                        columns={3}
                        ariaLabel={t('admin.shield_dlp_mode', 'What to do when it finds something')}
                        options={[
                            { value: 'ask', label: t('admin.shield_dlp_mode_ask_short', 'Ask'), description: t('admin.shield_dlp_mode_ask_desc', 'Show what was found and let the person choose: hide it, send anyway, or cancel.') },
                            { value: 'auto_redact', label: t('admin.shield_dlp_mode_redact_short', 'Hide it'), description: t('admin.shield_dlp_mode_redact_desc', 'Hide what was found and send the message. Nobody is interrupted.') },
                            { value: 'block', label: t('admin.shield_dlp_mode_block_short', 'Do not send'), description: t('admin.shield_dlp_mode_block_desc', 'Stop the message and ask the person to take the personal data out first.') },
                        ]}
                    />
                    <label htmlFor={reviewId} className="flex items-start gap-2.5 cursor-pointer">
                        <Checkbox
                            id={reviewId}
                            checked={f.dlpAlwaysReview}
                            onChange={e => f.setDlpAlwaysReview(e.target.checked)}
                            disabled={readOnly}
                            className="mt-0.5"
                        />
                        <span>
                            <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>
                                {t('admin.shield_dlp_always_review', 'Always show this check, even when nothing is found')}
                            </span>
                            <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {t('admin.shield_dlp_always_review_desc', 'Detection is never perfect. With this on, the person also gets a chance to mark something themselves on messages the check found nothing in.')}
                            </span>
                        </span>
                    </label>
                </div>
            )}
        </ToggleCard>
    );
}

