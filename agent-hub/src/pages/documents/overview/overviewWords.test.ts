import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { familyLabel, fileKindLabel, useOriginLabel } from './overviewWords';

const t = ((_key: string, fallback?: string) => fallback ?? _key) as TranslateFn;

describe('the words of a file\'s type', () => {
    it('a type chip names its family in the plural, a row names one file', () => {
        expect(familyLabel('image', t)).toBe('Pictures');
        expect(fileKindLabel('image', t)).toBe('Picture');
    });

    it('a file of another family is called by its family', () => {
        expect(fileKindLabel('word', t)).toBe('Word');
        expect(fileKindLabel('pdf', t)).toBe('PDF');
    });
});

describe('where a library row came from', () => {
    const row = (over: Record<string, unknown> = {}) => ({ userId: 'me', docType: 'file', ...over }) as Parameters<ReturnType<typeof useOriginLabel>>[0];

    it('a file kept from a chat names that chat', () => {
        const { result } = renderHook(() => useOriginLabel('me', {}));
        expect(result.current(row({ file: { format: 'docx', family: 'word', version: 2, size: 1, origin: { kind: 'conversation', conversationTitle: 'Groet-regel' } } }))).toBe('From chat ‘Groet-regel’');
    });

    it('a row shared by somebody whose name is not known says a colleague shared it, not "shared with you" beside "Shared with me"', () => {
        const { result } = renderHook(() => useOriginLabel('me', {}));
        expect(result.current(row({ userId: 'anna', docType: 'page' }))).toBe('Shared by a colleague');
    });

    it('a file the person added says so', () => {
        const { result } = renderHook(() => useOriginLabel('me', {}));
        expect(result.current(row({ file: { format: 'docx', family: 'word', version: 1, size: 1, origin: { kind: 'upload' } } }))).toBe('Added by you');
    });

    it('a file started empty from New was made by the person, not added', () => {
        const { result } = renderHook(() => useOriginLabel('me', {}));
        expect(result.current(row({ file: { format: 'docx', family: 'word', version: 1, size: 1, origin: { kind: 'blank' } } }))).toBe('Made by you');
    });
});
