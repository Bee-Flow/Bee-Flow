import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { familyLabel, fileKindLabel } from './overviewWords';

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
