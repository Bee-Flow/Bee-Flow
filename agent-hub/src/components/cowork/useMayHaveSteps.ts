import { useEntitlements } from '../licensing/EntitlementsContext';

/** Whether the organisation has automations: then a new assignment gets fixed steps, set up and tested before it runs. */
export function useMayHaveSteps(): boolean {
    const ent = useEntitlements() as { loading: boolean; can?: (id: string) => boolean };
    return !ent.loading && typeof ent.can === 'function' && ent.can('automations');
}
