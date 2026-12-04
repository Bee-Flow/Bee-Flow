import { Users, Lock } from 'lucide-react';
import { useId } from 'react';
import { SECTION_IDS } from '../useLookForm';
import LookSectionHeader from './LookSectionHeader';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Switch } from '@/ui/fields';
import type { LookForm, LookSectionProps } from '../useLookForm';
import { useTranslation } from '@/hooks/useTranslation';

/**
 * AccessSection — per-user override toggle. The Look is ONE theme for the
 * whole server (brandingStore.getOrgDefault takes no organisation), so the
 * copy says so: a platform admin on a server with several organisations must
 * not think they are changing one of them. When off, everyone sees this theme
 * exactly as set and the Settings → Appearance theme picker hides itself.
 */
export default function AccessSection({ form, setForm, saving }: LookSectionProps) {
    const { t } = useTranslation();
    const allow = !!form.allowUserOverride;
    const labelId = useId();
    return (
        <section
            id={SECTION_IDS.access}
            aria-labelledby={`${SECTION_IDS.access}-heading`}
        >
            <LookSectionHeader
                id={`${SECTION_IDS.access}-heading`}
                title={t('appearance.access_member_access', 'Member access')}
                description={t('appearance.access_control_whether_individual_members_can', 'This theme applies to everyone on this server. Choose whether people may pick their own theme on their own device.')}
            />
            <div className="flex items-center gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4">
                <div
                    className={cx('grid size-9 shrink-0 place-items-center rounded-full', allow ? 'bg-[var(--ui-bg-selected)] text-[var(--ui-text)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]')}
                >
                    {allow ? <Users className="size-4" aria-hidden="true" /> : <Lock className="size-4" aria-hidden="true" />}
                </div>
                <div className="min-w-0 flex-1">
                    <p id={labelId} className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        {t('appearance.access_allow_members_to_pick_their_own_theme', 'Allow members to pick their own theme')}
                    </p>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {allow
                            ? t('platform_panels.access_on', 'People see a theme switcher in the sidebar and a section in their settings.')
                            : t('platform_panels.access_off', 'Everyone sees the theme for this server, whatever they picked on their own device.')}
                    </p>
                </div>
                <Switch
                    checked={allow}
                    onChange={(next: boolean) => setForm((f: LookForm | null) => ({ ...(f as LookForm), allowUserOverride: next }))}
                    disabled={saving}
                    aria-labelledby={labelId}
                />
            </div>
        </section>
    );
}
