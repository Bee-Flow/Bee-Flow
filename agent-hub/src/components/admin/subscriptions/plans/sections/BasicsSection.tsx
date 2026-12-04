import { Building2, Users } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import ChoiceCards from '@/components/shared/ChoiceCards';
import { Field, Input, Textarea } from '../../ui/Input';
import type { PlanSectionProps } from '../usePlanForm';

export function BasicsSection({ form, update }: PlanSectionProps) {
    const { t } = useTranslation();
    return (
        <div className="space-y-5">
            <div>
                <h3 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)] mb-1">{t('admin_subscriptions.basics_title', 'Basics')}</h3>
                <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('admin_subscriptions.basics_desc', 'Who this plan is for and how it appears to customers.')}</p>
            </div>

            <Field label={t('admin_subscriptions.basics_type', 'Plan type')} hint={t('admin_subscriptions.basics_type_hint', 'who this plan is sold to')}>
                <ChoiceCards
                    value={form.plan_type}
                    onChange={v => update('plan_type', v)}
                    options={[
                        { value: 'organization', label: t('admin_subscriptions.basics_org', 'Organization'), description: t('admin_subscriptions.basics_org_desc', 'For teams & companies'), Icon: Building2 },
                        { value: 'consumer',     label: t('admin_subscriptions.basics_consumer', 'Consumer'), description: t('admin_subscriptions.basics_consumer_desc', 'For individuals'),      Icon: Users },
                    ]}
                />
            </Field>

            <Field label={t('admin_subscriptions.basics_name', 'Plan name *')}>
                <Input
                    value={form.name}
                    onChange={e => update('name', e.target.value)}
                    placeholder={t('admin_subscriptions.basics_name_placeholder', 'e.g. Pro, Enterprise')}
                    autoFocus
                />
            </Field>

            <Field label={t('admin_subscriptions.basics_tagline', 'Tagline')} hint={t('admin_subscriptions.basics_tagline_hint', 'short marketing line shown in onboarding cards')}>
                <Input
                    value={form.tagline}
                    onChange={e => update('tagline', e.target.value)}
                    placeholder={t('admin_subscriptions.basics_tagline_placeholder', 'e.g. Best for Nextcloud teams')}
                />
            </Field>

            <Field label={t('admin_subscriptions.basics_description', 'Description')}>
                <Textarea
                    value={form.description}
                    onChange={e => update('description', e.target.value)}
                    placeholder={t('admin_subscriptions.basics_description_placeholder', 'Brief description of this plan')}
                    rows={2}
                />
            </Field>
        </div>
    );
}
