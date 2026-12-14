import { createContext } from 'react';
import type DraftQueue from './draftQueue';

/** Scoped to one builder. Standalone settings forms can still save directly. */
export const EditorQueue = createContext<DraftQueue | null>(null);
