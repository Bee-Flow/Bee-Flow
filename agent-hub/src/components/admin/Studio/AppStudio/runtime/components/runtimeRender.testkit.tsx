import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { RuntimeProvider, buildScope, DEFAULT_RUNTIME } from '../RuntimeContext';

/** A component inside the runtime context of the run view (or whatever `overrides` say), over a scope that holds `scope`. */
export function withRuntime(ui: ReactElement, overrides = {}, scope: Record<string, unknown> = {}) {
    const value = { ...DEFAULT_RUNTIME, scope: buildScope({ now: '2026-01-01T00:00:00.000Z', ...scope }), ...overrides };
    return render(<RuntimeProvider value={value}>{ui}</RuntimeProvider>);
}
