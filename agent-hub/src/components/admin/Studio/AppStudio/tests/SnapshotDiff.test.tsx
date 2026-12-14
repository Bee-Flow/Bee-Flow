import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import SnapshotDiff, { diffLines, foldSame, readableWords, summarise } from './SnapshotDiff';

const kinds = (a: string, b: string) => diffLines(a, b).filter((l) => l.kind !== 'same').map((l) => `${l.kind === 'added' ? '+' : '-'}${l.text}`);

describe('the difference between two looks', () => {
    it('lists the lines that went and the lines that came, and leaves the rest', () => {
        expect(kinds('a\nb\nc', 'a\nB\nc')).toEqual(['-b', '+B']);
        expect(kinds('a\nb', 'a\nb\nc')).toEqual(['+c']);
        expect(kinds('a\nb\nc', 'a\nc')).toEqual(['-b']);
        expect(kinds('same', 'same')).toEqual([]);
    });

    it('still finds a change in two very long looks, without a table that grows with both', () => {
        const long = Array.from({ length: 3000 }, (_, i) => `line ${i}`);
        const after = [...long];
        after[1500] = 'changed';
        expect(kinds(long.join('\n'), after.join('\n'))).toEqual(['-line 1500', '+changed']);
    });

    it('folds a long stretch of unchanged lines into one line', () => {
        const lines = Array.from({ length: 40 }, (_, i) => `l${i}`);
        const after = [...lines];
        after[20] = 'x';
        const shown = foldSame(diffLines(lines.join('\n'), after.join('\n')));
        expect(shown.filter((l) => l.kind === 'folded')).toHaveLength(2);
        expect(shown.length).toBeLessThan(20);
    });

    it('tells a person which words changed and how many other lines differ, apart from the markup', () => {
        const before = '<div class="a">\n  "Welcome"\n  <button>\n    "Save"';
        const after = '<div class="b">\n  "Welcome"\n  <button>\n    "Send"';
        expect(summarise(diffLines(before, after))).toEqual({ removed: ['Save'], added: ['Send'], other: 2 });
        expect(readableWords(after)).toEqual(['Welcome', 'Send']);
    });

    it('draws the changed lines with a + or a - in front, and says when nothing differs', () => {
        const { unmount } = render(<SnapshotDiff before={'<div>\n  "Old"'} after={'<div>\n  "New"'} />);
        expect(screen.getByTestId('snapshot-diff').textContent).toContain('-   "Old"');
        expect(screen.getByTestId('snapshot-diff').textContent).toContain('+   "New"');
        unmount();
        render(<SnapshotDiff before="same" after="same" />);
        expect(screen.getByTestId('snapshot-same')).toBeTruthy();
    });
});
