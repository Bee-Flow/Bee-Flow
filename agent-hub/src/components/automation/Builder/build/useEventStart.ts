import { useCallback, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import { selectableSources } from '@/api/queries/automation/triggerCatalog';
import { localizedSources } from '../flow/eventNames';
import type { FlowStep } from '../flow/types';
import type { AddStepOptions, AddStepPayload } from './addStepModel';

interface Target {
    automationId?: string | null;
    scopeKey?: string | null;
    start?: FlowStep | null;
}

interface Pending extends Target {
    payload: AddStepPayload;
    options?: AddStepOptions;
}

interface Props extends Target {
    locked: boolean;
    catalog: unknown;
    insert: (payload: AddStepPayload | null, options?: AddStepOptions) => void;
}

function sameTarget(current: Target, before: Target) {
    return current.automationId === before.automationId && current.scopeKey === before.scopeKey
        && current.start?.id === before.start?.id && current.start?.kind === before.start?.kind;
}

function needsEvent(payload: AddStepPayload | null, start: FlowStep | null | undefined): payload is AddStepPayload {
    if (payload?.kind !== 'trigger' || payload.triggerKind !== 'app_event') return false;
    return !!payload.asSecondaryTrigger || start?.kind !== 'app_event';
}

/** Choose a source before touching the graph, undo stack or autosave. */
export function useEventStart({ insert, locked, catalog, automationId, scopeKey, start }: Props) {
    const { t } = useTranslation();
    const [pending, setPending] = useState<Pending | null>(null);
    const addStepAt = useCallback((payload: AddStepPayload | null, options?: AddStepOptions) => {
        if (locked) return;
        if (!needsEvent(payload, start)) return insert(payload, options);
        if (!selectableSources(localizedSources(catalog, t)).length) {
            toast.info(t('automations.trigger_editors.no_sources', 'No event sources are available to you yet. Check your connections and app access.'));
            return;
        }
        setPending({ automationId, scopeKey, start, payload, options });
    }, [insert, locked, catalog, t, automationId, scopeKey, start]);

    const valid = pending && !locked && sameTarget({ automationId, scopeKey, start }, pending);
    if (pending && !valid) setPending(null);
    const providers = valid ? selectableSources(localizedSources(catalog, t)) : [];
    const onPick = (provider: string, event: string) => {
        if (!pending || !valid || !providers.some(p => p.id === provider && p.events.some(e => e.id === event))) return;
        setPending(null);
        insert({ ...pending.payload, appEvent: { provider, event } }, pending.options);
    };
    const picker = valid ? { providers, onPick, onClose: () => setPending(null) } : null;
    return { addStepAt, picker };
}
