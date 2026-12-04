import { Building2, Users, Check, TrendingUp, Star, Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PLAN_TEMPLATES } from './planTemplates';
import type { PlanTemplate } from './planTemplates.types';
import { useTranslation } from '@/hooks/useTranslation';
import { Badge } from '../ui/Badge';
import { Banner } from '../ui/Banner';
import { Modal } from '../ui/Modal';
import { FOCUS_RING } from '@/ui/cx';
import SegmentedControl from '@/components/shared/SegmentedControl';

const AUDIENCE_FILTERS = [
    { value: 'all',          label: 'All' },
    { value: 'organization', label: 'Org',      icon: Building2 },
    { value: 'consumer',     label: 'Consumer', icon: Users },
];

interface PlanTemplateGalleryProps {
    open: boolean;
    onClose: () => void;
    onPick: (template: PlanTemplate) => void;
}

export function PlanTemplateGallery({ open, onClose, onPick }: PlanTemplateGalleryProps) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState('all');

    const counts = useMemo(() => ({
        all:           PLAN_TEMPLATES.length,
        organization:  PLAN_TEMPLATES.filter(tpl => tpl.audience === 'organization').length,
        consumer:      PLAN_TEMPLATES.filter(tpl => tpl.audience === 'consumer').length,
    }), []);

    const visible = useMemo(() => (
        filter === 'all'
            ? PLAN_TEMPLATES
            : PLAN_TEMPLATES.filter(tpl => tpl.audience === filter)
    ), [filter]);

    return (
        <Modal
            open={open}
            onClose={onClose}
            title={t('admin_subscriptions.plans_gallery_title', 'Start from a template')}
            subtitle={t('admin_subscriptions.plans_gallery_subtitle', 'Pick a curated plan to pre-fill the editor. You can edit anything before saving.')}
            width="max-w-5xl"
        >
            <div className="mb-4 flex items-center justify-between gap-3">
                <SegmentedControl
                    value={filter}
                    onChange={setFilter}
                    options={[
                        { value: 'all',          label: t('admin_subscriptions.plans_gallery_all', 'All'), badge: counts.all },
                        { value: 'organization', label: t('admin_subscriptions.plans_gallery_org', 'Org'), icon: <Building2 className="h-3.5 w-3.5" aria-hidden="true" />, badge: counts.organization },
                        { value: 'consumer',     label: t('admin_subscriptions.plans_gallery_consumer', 'Consumer'), icon: <Users className="h-3.5 w-3.5" aria-hidden="true" />, badge: counts.consumer },
                    ]}
                />
                <span className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                    {t('admin_subscriptions.plans_gallery_sync_note', 'Saving syncs to Stripe automatically for paid plans.')}
                </span>
            </div>

            <Banner tone="info" icon={Info} className="mb-4">
                {t('admin_subscriptions.plans_gallery_banner', "Subscriptions are for Bee Flow Cloud customers. Self-hosted installs use Community / Pro / Enterprise license keys instead (managed in Settings → License & Usage on the customer's server). Org tiers (Team / Business / Enterprise) bill per active seat; the org-wide message cap scales with seat count. White-label branding is a self-hosted Full-tier license-key feature and is never included on cloud plans.")}
            </Banner>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {visible.map(tpl => (
                    <TemplateCard key={tpl.id} template={tpl} onPick={() => onPick(tpl)} />
                ))}
            </div>
        </Modal>
    );
}

interface TemplateCardProps {
    template: PlanTemplate;
    onPick: () => void;
}

function TemplateCard({ template, onPick }: TemplateCardProps) {
    const { t } = useTranslation();
    const { plan, display, audience } = template;
    const isConsumer = audience === 'consumer';
    const isMetered = plan.billing_model === 'metered';

    return (
        <button
            type="button"
            onClick={onPick}
            className={`flex flex-col rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4 text-left transition-colors hover:border-[var(--ui-border-strong)] ${FOCUS_RING}`}
        >
            <div className="flex items-start justify-between gap-2 mb-2">
                <div className="flex flex-wrap gap-1.5">
                    <Badge tone={isConsumer ? 'success' : 'sky'} icon={isConsumer ? Users : Building2} size="sm">
                        {isConsumer ? t('admin_subscriptions.plans_gallery_consumer', 'Consumer') : t('admin_subscriptions.plans_gallery_org', 'Org')}
                    </Badge>
                    {plan.per_seat && <Badge tone="teal" icon={Users} size="sm">{t('admin_subscriptions.plans_gallery_per_seat', 'Per seat')}</Badge>}
                    {display.badge === 'FREE' && <Badge tone="teal" size="sm">{t('admin_subscriptions.plans_gallery_free', 'Free')}</Badge>}
                    {display.badge === 'PAYG' && <Badge tone="warning" icon={TrendingUp} size="sm">{t('admin_subscriptions.plans_gallery_payg', 'PAYG')}</Badge>}
                    {plan.is_default && <Badge tone="warning" icon={Star} size="sm">{t('admin_subscriptions.plans_gallery_default', 'Default')}</Badge>}
                    {plan.nc_recommended && <Badge tone="info" size="sm">{t('admin_subscriptions.plans_gallery_recommended', 'Recommended')}</Badge>}
                </div>
            </div>

            <h4 className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]">{display.title}</h4>
            <p className="mt-1 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)] line-clamp-2">{display.subtitle}</p>

            <div className="mt-3 mb-3">
                <span className="text-[length:var(--ui-text-xl)] leading-[var(--ui-leading-xl)] font-semibold text-[var(--ui-text)]">
                    {display.priceLabel}
                </span>
            </div>

            <ul className="space-y-1 mb-4">
                {display.highlights?.map(h => (
                    <li key={h} className="flex items-start gap-1.5 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                        <Check className="mt-0.5 size-3.5 shrink-0 text-[var(--ui-success)]" aria-hidden="true" />
                        <span>{h}</span>
                    </li>
                ))}
            </ul>

            {display.operatorNote && (
                <p className="mb-4 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                    <span className="font-medium text-[var(--ui-text)]">
                        {t('plan_templates.operator_note_label', 'Operator note, not shown to customers:')}
                    </span>{' '}
                    {display.operatorNote}
                </p>
            )}

            <span className="mt-auto inline-flex h-[var(--ui-height-control-sm)] items-center justify-center rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] px-3 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] font-medium text-[var(--ui-text)]">
                {t('admin_subscriptions.plans_gallery_use', 'Use this template')}
            </span>
        </button>
    );
}
