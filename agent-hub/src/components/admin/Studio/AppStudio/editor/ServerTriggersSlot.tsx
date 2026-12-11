import { lazy, Suspense } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';
import type { AppDefinition } from '../inspector/appDefinition';

// Editor only and schema 3: loaded when the Logic tab shows it, never with the app's run bundle.
const ServerTriggersPanel = lazy(() => import('./ServerTriggersPanel'));
const RecordTriggersPanel = lazy(() => import('./RecordTriggersPanel'));

/** For a builder: what the triggers are, and that the owner sets them up (collab/buildRights.ts `triggers`). */
function OwnersTriggers() {
    const { t } = useTranslation();
    return (
        <section className="mt-6 flex flex-col gap-1" data-testid="logic-server-triggers-owner">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t('studio_apps_h5.area_title', 'Triggers')}</h3>
            <OwnerPart text={t('studio_apps_schedule.panel.owner_only', 'The owner of the app sets up its triggers: they run its actions on the server with the owner’s access.')} />
        </section>
    );
}

/** The server triggers of the app in the Logic tab, once there is an app and a definition to edit. */
export default function ServerTriggersSlot({ app, definition, onCommit, disabled = false }: {
    app: { id: string } | null | undefined;
    definition: AppDefinition | null | undefined;
    onCommit?: (definition: AppDefinition) => void;
    disabled?: boolean;
}) {
    const mayTrigger = useMayDo('triggers');
    if (!app?.id || !definition || typeof onCommit !== 'function') return null;
    if (!mayTrigger) return <OwnersTriggers />;
    return (
        <Suspense fallback={null}>
            <ServerTriggersPanel appId={app.id} definition={definition} onCommit={onCommit} disabled={disabled} />
            <RecordTriggersPanel appId={app.id} definition={definition} onCommit={onCommit} disabled={disabled} />
        </Suspense>
    );
}
