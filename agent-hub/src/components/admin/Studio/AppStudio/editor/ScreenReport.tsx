import { MailCheck } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';
import { useAppEditor } from '../state/AppEditorContext';
import ReportDeliveryDialog from './ReportDeliveryDialog';
import { useReportDeliveryAvailable } from './ReportMailFields';
import MenuItem from './ScreenMenuItem';

/**
 * "Mail this report…" in a screen tab's menu (ScreenReportItem) and the dialog it opens (ScreenReportHost,
 * ReportDeliveryDialog). The menu closes when the entry is picked, so the screen whose dialog is open is
 * kept here, outside the menu. Offered only where report delivery is on and the person may set up what
 * runs by itself (the owner).
 */

let openScreenId: string | null = null;
const listeners = new Set<() => void>();
function setOpen(id: string | null): void {
    openScreenId = id;
    for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const useOpenScreenId = () => useSyncExternalStore(subscribe, () => openScreenId, () => null);

/** Whether a screen shows a measure: only then has a mailed report totals to hold (send_view reads the measures the screen shows). */
function showsMeasures(screen: AppScreen): boolean {
    return JSON.stringify(screen.sections ?? []).includes('"kind":"measures"');
}

function useOffered(): { appId: string | null; definition: AppDefinition | null; offered: boolean } {
    const { appId, definition } = useAppEditor() as { appId: string | null; definition: AppDefinition | null };
    const deliveryOn = useReportDeliveryAvailable(appId);
    const mayTrigger = useMayDo('triggers');
    return { appId, definition, offered: deliveryOn && mayTrigger && !!definition };
}

/** The menu entry; disabled, with the reason, on a screen that shows no measure. */
export function ScreenReportItem({ screen, closeMenu }: { screen: AppScreen; closeMenu: () => void }) {
    const { t } = useTranslation();
    const { offered } = useOffered();
    if (!offered) return null;
    const ready = showsMeasures(screen);
    return (
        <MenuItem
            icon={MailCheck}
            label={t('studio_reports.delivery_ui.menu', 'Mail this report…')}
            disabled={!ready}
            title={ready ? undefined : t('studio_reports.delivery_ui.menu_no_measures', 'Put a chart or a tile over a measure on this screen first: the mail holds its totals.')}
            onClick={() => { closeMenu(); setOpen(screen.id ?? null); }}
        />
    );
}

/** The dialog of the screen whose entry was picked. */
export function ScreenReportHost({ onCommit }: { onCommit: ((def: AppDefinition) => void) | undefined }) {
    const id = useOpenScreenId();
    const { appId, definition, offered } = useOffered();
    const screen = id ? (definition?.screens || []).find((s) => s.id === id) ?? null : null;
    if (!offered || !screen || !definition || !onCommit) return null;
    return <ReportDeliveryDialog open onClose={() => setOpen(null)} appId={appId} screen={screen} definition={definition} onCommit={onCommit} />;
}
