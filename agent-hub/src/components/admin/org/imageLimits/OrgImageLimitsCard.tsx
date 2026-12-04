import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { EMPTY_IMAGE_LIMITS_INPUT } from '@/utils/imageLimits';
import type { ImageLimitsInput } from '@/utils/imageLimits';
import ImageLimitsField from './ImageLimitsField';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface OrgImageLimitsCardProps<T extends { imageLimits?: ImageLimitsInput }> {
    orgData: T;
    setOrgData: Dispatch<SetStateAction<T | null>>;
}

/**
 * The organisation's default image limits per user, part of the organisation
 * form (its save bar sends them). Groups and users can set their own, which
 * come first.
 */
export default function OrgImageLimitsCard<T extends { imageLimits?: ImageLimitsInput }>({ orgData, setOrgData }: OrgImageLimitsCardProps<T>) {
    const { t } = useTranslation();
    return (
        <div className="space-y-3">
            <div>
                <h3 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('image_limits.org_title', 'Image limits')}</h3>
                <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('image_limits.org_desc', 'How many images each user may generate. This is the default for everyone; a group or a user can have their own limits, which come first.')}</p>
            </div>
            <ImageLimitsField
                value={orgData.imageLimits ?? EMPTY_IMAGE_LIMITS_INPUT}
                onChange={v => setOrgData(p => (p ? { ...p, imageLimits: v } : p))}
                label={t('image_limits.org_label', 'Images per user')}
            />
        </div>
    );
}
