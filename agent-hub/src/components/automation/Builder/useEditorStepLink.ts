import { useEffect, useRef } from 'react';

/**
 * A link from the forms directory can name an additional entry point.
 * Wait for an actual node in the loaded graph, consume its address once
 * and keep it out of the run inspector.
 */
export default function useEditorStepLink(
    stepId: string | null | undefined,
    ready: boolean,
    stepById: (id: string) => unknown,
    open: (id: string) => void,
    report: (patch: { stepId: null }, opts: { replace: true }) => void,
) {
    const opened = useRef<string | null>(null);
    useEffect(() => {
        if (!stepId) {
            opened.current = null;
            return;
        }
        if (!ready || opened.current === stepId || !stepById(stepId)) return;
        opened.current = stepId;
        open(stepId);
        report({ stepId: null }, { replace: true });
    }, [stepId, ready, stepById, open, report]);
}
