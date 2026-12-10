import { dataCacheKey, resolveBinding, resolveBindingFilters, resolveBindingShape } from '../resolveBinding';
import type { BindingInput, DataBinding, Scope } from '../resolveBinding.types';
import { fetchBinding } from '../useAppDataSource';
import type { DataState } from '../DataContext';
import type { ClientStepEnv } from './clientSteps';
import type { SeqState } from './serverSteps';

/** An action can read bindings the screen never mounted, and must read again after a server step. */
export async function readActionBinding(env: ClientStepEnv, binding: BindingInput, state: SeqState): Promise<unknown> {
    const bag = env.liveBag(state);
    const cached = resolveBinding(binding, bag);
    const appId = env.ctx.appId;
    if (!appId || !binding || typeof binding !== 'object'
        || (binding.kind !== 'record' && binding.kind !== 'records' && binding.kind !== 'aggregate')) return cached.value;

    const scope = bag.scope as Scope;
    const planned = resolveBindingFilters(resolveBindingShape(binding, scope), scope) as DataBinding | null | undefined;
    const key = dataCacheKey(planned);
    if (!key || !planned) return binding.kind === 'record' ? null : [];
    const entry = (bag.dataState as DataState | null)?.[key];
    if (!state.run?.serverSteps && entry?.status === 'success') return cached.value;

    // Bypass the screen cache and its in-flight batch. Project pick/path using the
    // same binding resolver once the committed rows have arrived.
    const result = await fetchBinding(appId, planned, { actionRead: true });
    const dataState = { [key]: { status: 'success', result } };
    return resolveBinding(binding, { ...bag, dataState }).value;
}
