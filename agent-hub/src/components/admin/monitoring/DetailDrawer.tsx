import { useMemo } from 'react';
import SideDrawer from '@/components/shared/SideDrawer';
import { useViewport } from '@/hooks/useViewport';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_XS } from '@/ui/cx';
import { callName } from './shared/callLabels';
import { DrawerBreakdown, DrawerStats, RelatedCalls } from './drawer/DrawerSections';
import type { DrawerDetail, ModelRate, UsageRow } from './drawer/drawerTypes';

interface DetailDrawerProps {
    detail: DrawerDetail;
    modelCosts: Record<string, ModelRate | undefined>;
    costPerModel: Record<string, number>;
    recent: UsageRow[];
    /** overlay: over the right of the positioned pane that scrolls itself; modal: a right-side dialog (a phone, or a page whose frame scrolls). */
    mode?: 'overlay' | 'modal';
    onClose: () => void;
}

/**
 * One model's or agent's totals, token breakdown and recent calls, in the
 * shared SideDrawer: a card over the right of the page (its host is the
 * positioned content pane), a right-side dialog on a phone.
 */
export function DetailDrawer({ detail, modelCosts, costPerModel, recent, mode = 'overlay', onClose }: DetailDrawerProps) {
    const { type, data } = detail;
    const { t } = useTranslation();
    const { isMobile } = useViewport();
    const eyebrow = type === 'model' ? t('admin_polish.drawer_model_details', 'Model details') : t('admin_polish.drawer_agent_details', 'Agent details');

    // Get recent calls related to this item
    const relatedCalls = useMemo(() => {
        if (type === 'model') return recent.filter((r) => r.model === data.model).slice(0, 20);
        if (type === 'agent') return recent.filter((r) => r.agent_name === data.agent_name).slice(0, 20);
        return [];
    }, [type, data, recent]);

    return (
        <SideDrawer
            open
            onClose={onClose}
            mode={isMobile ? 'modal' : mode}
            width={440}
            ariaLabel={eyebrow}
            testId="monitoring-detail"
            header={(
                <div className="min-w-0">
                    <div className={cx('font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>{eyebrow}</div>
                    <div className={cx('truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                        {type === 'model' ? data.model : callName(data, t)}
                    </div>
                </div>
            )}
        >
            <DrawerStats type={type} data={data} costPerModel={costPerModel} />
            <DrawerBreakdown type={type} data={data} modelCosts={modelCosts} />
            <RelatedCalls type={type} calls={relatedCalls} modelCosts={modelCosts} />
        </SideDrawer>
    );
}
