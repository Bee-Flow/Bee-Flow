import { createContext } from 'react';
import type { FormRunStartResult } from '../formRunContract';

/** An address can be inspected from either the canvas or Advanced settings. */
export const WebhookActions = createContext<{
    canEdit: boolean;
    blocked: boolean;
    openRun: (runId: string) => void;
    prepare: () => Promise<{ draftRevision?: string } | null | undefined>;
    test: (id: string, payload: object) => Promise<FormRunStartResult>;
} | null>(null);
