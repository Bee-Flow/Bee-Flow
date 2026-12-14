import { useEffect, useRef, useState } from 'react';
import { RefusedError } from '@/api/mutate';
import { apiJson } from '@/api/typedRequest';
import { isObject } from '../state/actionSteps';
import type { Preview } from './config';
import { isResult, type Result } from './results';

const knownErrors = new Set([
    'analysis_options', 'analysis_empty', 'analysis_limit', 'analysis_field', 'analysis_number',
    'analysis_label', 'analysis_date', 'analysis_access', 'analysis_range', 'forecast_gaps',
    'forecast_cycle', 'forecast_short', 'forecast_span', 'predict_short', 'predict_target',
    'predict_limit', 'predict_constant', 'predict_features', 'predict_scenario', 'outlier_short',
    'optimize_units', 'optimize_duplicate', 'budget_complex', 'budget_limit', 'assignment_duplicate',
    'assignment_limit', 'route_coordinates', 'route_start', 'route_limit',
]);

type ResponseState = { result?: Result; problem?: string; busy?: boolean };

function problemOf(error: unknown): string {
    if (!(error instanceof RefusedError)) return 'run_failed';
    if (error.status === 403) return 'analysis_access';
    const code = isObject(error.body) ? error.body.code : null;
    if (typeof code === 'string' && knownErrors.has(code)) return code;
    return error.status === 400 ? 'analysis_options' : 'run_failed';
}

/** Never offer a previous response for insertion after any edit, including while a request is in flight. */
export function usePreview(appId: string) {
    const [state, set] = useState<ResponseState>({});
    const active = useRef<AbortController | null>(null);
    useEffect(() => () => active.current?.abort(), []);
    const clear = () => {
        active.current?.abort();
        active.current = null;
        set({});
    };
    const run = async (input: Preview) => {
        active.current?.abort();
        if (input.analysis.kind === 'predict' && !input.analysis.features.length) {
            set({ problem: 'predict_features' });
            return;
        }
        const controller = new AbortController();
        active.current = controller;
        set({ busy: true });
        try {
            const value = await apiJson('POST /api/studio-apps/{id}/data/analysis', {
                params: { id: appId }, body: input, init: { signal: controller.signal },
            });
            if (!controller.signal.aborted) set(isResult(value) ? { result: value } : { problem: 'bad_result' });
        } catch (error) {
            if (!controller.signal.aborted) set({ problem: problemOf(error) });
        }
    };
    return { ...state, run, clear };
}
