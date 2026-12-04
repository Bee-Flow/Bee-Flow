import { Tag, Plus, Percent, Euro, Hash, Clock, ToggleLeft, ToggleRight } from 'lucide-react';
import { useState } from 'react';
import { PromoEditor } from './PromoEditor';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { toast } from '@/components/shared/Toast';
import { useResource, apiJson } from '../hooks/useApi';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';
import ViewHeader from '../ui/ViewHeader';
import Spinner from '@/components/shared/Spinner';

/** One promotion code in `GET /api/stripe/promo-codes`. */
interface PromoCode {
    id: string;
    code: string;
    name?: string | null;
    active: boolean;
    discountType: string;
    discountValue: number;
    currency?: string | null;
    duration?: string;
    durationMonths?: number | null;
    maxRedemptions?: number | null;
    timesRedeemed?: number | null;
    expiresAt?: string | null;
    firstTimeOnly?: boolean;
}

export function PromosView() {
    const { t } = useTranslation();
    const { data: codes = [], loading, reload } = useResource<PromoCode[]>('/api/stripe/promo-codes', { initial: [] });
    const [creating, setCreating] = useState(false);

    const toggle = async (code: PromoCode) => {
        const action = code.active ? 'deactivate' : 'activate';
        try {
            await apiJson(`/api/stripe/promo-codes/${code.id}/${action}`, { method: 'PUT' });
            toast.success(code.active
                ? t('admin_subscriptions.promos_deactivated', '{code} deactivated.', { code: code.code })
                : t('admin_subscriptions.promos_activated', '{code} activated.', { code: code.code }));
            reload();
        } catch (e) {
            toast.error(messageOf(e, code.active ? t('admin_subscriptions.promos_deactivate_failed', 'deactivate failed') : t('admin_subscriptions.promos_activate_failed', 'activate failed')));
        }
    };

    if (creating) {
        return <PromoEditor onBack={() => setCreating(false)} onCreated={() => { setCreating(false); reload(); }} />;
    }

    return (
        <div className="p-6 md:p-8">
            <ViewHeader className="mb-5"
                title={t('admin_subscriptions.promos_title', 'Promotion codes')}
                description={t('admin_subscriptions.promos_desc', 'Create and manage discount codes that customers can apply at Stripe checkout.')}
                status={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>{t('admin_subscriptions.promos_new_code', 'New code')}</Button>}
            />

            {loading ? (
                <div className="flex justify-center py-12"><Spinner label={t('admin_subscriptions.promos_loading', 'Loading promo codes…')} /></div>
            ) : codes.length === 0 ? (
                <EmptyState
                    icon={Tag}
                    title={t('admin_subscriptions.promos_empty', 'No promotion codes yet')}
                    message={t('admin_subscriptions.promos_empty_desc', 'Create your first one to start running discount campaigns.')}
                    action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>{t('admin_subscriptions.promos_create', 'Create code')}</Button>}
                />
            ) : (
                <div className="flex flex-col gap-3">
                    {codes.map(c => (
                        <Card key={c.id} className={`!p-4 flex items-center justify-between gap-4 ${c.active ? '' : 'opacity-60'}`} hover>
                            <div className="flex items-center gap-4 min-w-0 flex-1">
                                <div className={`px-3 py-2 rounded-[var(--ui-radius-md)] font-mono font-semibold text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] whitespace-nowrap ${
                                    c.active ? 'bg-[var(--ui-success-soft)] text-[var(--ui-text)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]'
                                }`}>
                                    {c.code}
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]">
                                        {c.discountType === 'percent' ? (
                                            <><Percent className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true" /> {t('admin_subscriptions.promos_percent_off', '{value}% off', { value: c.discountValue })}</>
                                        ) : (
                                            <><Euro className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true" /> {t('admin_subscriptions.promos_amount_off', '{amount} {currency} off', { amount: (c.discountValue / 100).toFixed(2), currency: c.currency?.toUpperCase() })}</>
                                        )}
                                        <span className="font-normal text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                                            · {c.duration === 'once' ? t('admin_subscriptions.promos_one_time', 'one-time') : c.duration === 'forever' ? t('admin_subscriptions.promos_forever_lc', 'forever') : t('admin_subscriptions.promos_months_short', '{n}mo', { n: c.durationMonths })}
                                        </span>
                                    </div>
                                    {c.name && <div className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)] mt-0.5">{c.name}</div>}
                                    <div className="flex items-center flex-wrap gap-3 mt-1 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                                        <span className="inline-flex items-center gap-1">
                                            <Hash className="size-3.5" aria-hidden="true" /> {c.maxRedemptions
                                                ? t('admin_subscriptions.promos_used_of', '{count}/{max} used', { count: c.timesRedeemed || 0, max: c.maxRedemptions })
                                                : t('admin_subscriptions.promos_used', '{count} used', { count: c.timesRedeemed || 0 })}
                                        </span>
                                        {c.expiresAt && (
                                            <span className="inline-flex items-center gap-1">
                                                <Clock className="size-3.5" aria-hidden="true" /> {t('admin_subscriptions.promos_expires', 'expires {date}', { date: new Date(c.expiresAt).toLocaleDateString() })}
                                            </span>
                                        )}
                                        {c.firstTimeOnly && <span className="text-[var(--ui-warning)]">{t('admin_subscriptions.promos_new_only', 'new customers only')}</span>}
                                    </div>
                                </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <Badge tone={c.active ? 'success' : 'danger'} size="sm">
                                    {c.active ? t('admin_subscriptions.promos_active', 'Active') : t('admin_subscriptions.promos_inactive', 'Inactive')}
                                </Badge>
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    icon={c.active ? ToggleRight : ToggleLeft}
                                    onClick={() => toggle(c)}
                                >
                                    {c.active ? t('admin_subscriptions.promos_deactivate', 'Deactivate') : t('admin_subscriptions.promos_activate', 'Activate')}
                                </Button>
                            </div>
                        </Card>
                    ))}
                </div>
            )}
        </div>
    );
}
