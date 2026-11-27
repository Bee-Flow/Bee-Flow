import { describe, it, expect, beforeEach } from 'vitest';
import { rememberSidebarOpen, rememberedSidebarOpen } from './sidebarMemory';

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
