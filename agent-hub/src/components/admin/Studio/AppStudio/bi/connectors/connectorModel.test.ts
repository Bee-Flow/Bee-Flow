import { describe, expect, it } from 'vitest';
import { labelForKind } from './connectorModel';

const t = (_key: string, english?: unknown) => String(english);

describe('labelForKind', () => {
    it('names a file source "File", never by its code', () => {
        expect(labelForKind('file', t as never)).toBe('File');
        expect(labelForKind('rest', t as never)).toBe('Web address');
    });
});
