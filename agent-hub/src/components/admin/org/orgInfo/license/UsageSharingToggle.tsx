import type { Dispatch, SetStateAction } from 'react';
import { useLicenseText } from './licenseShared';
import type { OrgUsageData } from './licenseShared';
import { SECTION_HEADING } from '../orgInfoShared';
import OrgSwitchRow from '../../OrgSwitchRow';
import { cx, TEXT_SM } from '@/ui/cx';

interface UsageSharingToggleProps<T extends OrgUsageData> {
    orgData: T;
    setOrgData: Dispatch<SetStateAction<T | null>>;
}

/**
 * AI usage sharing. The switch merely splits the plan's cost budget, so the
 * caller shows it only when there is one. It is a field of this row's form,
 * saved with the row's save bar (useOrgInfoForm 'license').
 */
export default function UsageSharingToggle<T extends OrgUsageData>({ orgData, setOrgData }: UsageSharingToggleProps<T>) {
    const { t } = useLicenseText();
    return (
        <div className="space-y-3 pt-2">
            <div>
                <h3 className={SECTION_HEADING}>{t('org.share_usage', 'AI usage sharing')}</h3>
                <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('org.share_usage_desc', 'Choose whether your team shares one AI-usage budget, or whether each user gets their own slice.')}</p>
            </div>
            <OrgSwitchRow
                checked={!!orgData.usagePooled}
                onChange={(next) => setOrgData(p => ({ ...p, usagePooled: next }) as T)}
                label={t('org.share_usage_label', 'Share AI usage across the organisation')}
                description={(
                    <>
                        {t('org.share_usage_explainer', 'When on, every user shares the plan\'s cost budget. When off, the budget is divided equally between active users so each user gets their own slice for the period.')}
                        {' '}
                        <span className="font-medium text-[var(--ui-text)]">
                            {orgData.usagePooled
                                ? t('org.share_usage_on', 'Pooled across the organisation')
                                : t('org.share_usage_off', 'Each user has their own budget')}
                        </span>
                    </>
                )}
            />
        </div>
    );
}
