import type { PlanState } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';

/** The sample shows one result. Other steps may also send, even if they had nothing to send during the test. */
export default function DeliveryNotice({ plan, t }: { plan: PlanState; t: TranslateFn }) {
    const targets = Object.values(plan.draft?.recipients ?? {}).filter(address => address && address !== 'owner');
    const addresses = [...new Set(targets.filter(address => address !== '*').flatMap(address => address.split(',')))];
    const dynamic = targets.includes('*') || (plan.draft?.permissions?.sends === 'others' && !addresses.length);
    if (!dynamic && !addresses.length) return null;
    return <div className="grid gap-2 [overflow-wrap:anywhere]" data-testid="cowork-delivery-notice">
        {addresses.length > 0 && <Banner tone="warning" message={t('cowork_guide.plan_addresses', 'These steps can send messages to {who}. Check the addresses before approving.', { who: addresses.join(', ') })} />}
        {dynamic && <Banner tone="warning" message={t('cowork_guide.plan_dynamic', 'Some recipients are chosen during the run. Review the sending steps before approving.')}/>}
    </div>;
}
