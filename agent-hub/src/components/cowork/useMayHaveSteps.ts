import { useEntitlements } from '../licensing/EntitlementsContext';

/** Whether the organisation has automations: then a new assignment gets fixed steps, set up and tested before it runs. */
export function useMayHaveSteps(): boolean {
    const ent = useEntitlements();
    return !ent.loading && !ent.error && !ent.degraded && typeof ent.can === 'function' && ent.can('automations');
}
