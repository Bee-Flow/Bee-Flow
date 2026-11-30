import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useState } from 'react';
import { rememberSidebarOpen, rememberedSidebarOpen, useCollapseForRail } from './sidebarMemory';

// The sidebar's open/collapsed choice survives a reload, per person: read
// before the hub knows its current storage user, so it takes the id itself.

beforeEach(() => { localStorage.clear(); });

describe('sidebarMemory', () => {
    it('falls back when nothing was chosen', () => {
        expect(rememberedSidebarOpen('u1', true)).toBe(true);
        expect(rememberedSidebarOpen('u1', false)).toBe(false);
    });

    it('remembers a collapse for the same person only', () => {
        rememberSidebarOpen('u1', false);
        expect(rememberedSidebarOpen('u1', true)).toBe(false);
        expect(rememberedSidebarOpen('u2', true)).toBe(true);
        rememberSidebarOpen('u1', true);
        expect(rememberedSidebarOpen('u1', false)).toBe(true);
    });

    it('remembers nothing without a person', () => {
        rememberSidebarOpen(undefined, false);
        expect(rememberedSidebarOpen(undefined, true)).toBe(true);
    });
});

describe('useCollapseForRail', () => {
    it('collapses the sidebar while asked and gives back the open state it had', () => {
        const { result, rerender } = renderHook(({ collapse }) => {
            const [open, setOpen] = useState(true);
            useCollapseForRail(collapse, open, setOpen);
            return open;
        }, { initialProps: { collapse: false } });
        expect(result.current).toBe(true);
        rerender({ collapse: true });
        expect(result.current).toBe(false);
        rerender({ collapse: false });
        expect(result.current).toBe(true);
    });
});
