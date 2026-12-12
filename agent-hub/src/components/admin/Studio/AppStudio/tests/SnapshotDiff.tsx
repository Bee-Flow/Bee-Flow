/**
 * The difference between two looks of a screen (the approved baseline and the new one), as text:
 * every line of the new look that is not in the approved one starts with "+", every line that
 * went starts with "-". Lines that stayed are shown in grey, and a long stretch of them is folded
 * into one line, so the change is what the eye finds.
 *
 * A person who does not read markup is told first, in plain sentences, which words of the page
 * changed and how many other differences there are in how the screen is built; the lines
 * themselves sit under a closed "details" for whoever wants them.
 */
import useTranslation from '@/hooks/useTranslation';

export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string };

const MAX_LCS_LINES = 1500;
const CONTEXT = 3;

/** The lines both looks share at the start and at the end, and what is left between them (kept apart). */
function trimEdges(a: string[], b: string[]): { head: number; tail: number } {
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
    return { head, tail };
}

/** The lines of the middle part: a longest common subsequence table, walked from the start. */
function walkMiddle(a: string[], b: string[]): DiffLine[] {
    const width = b.length + 1;
    const table = new Uint16Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i -= 1) {
        for (let j = b.length - 1; j >= 0; j -= 1) {
            table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
        }
    }
    const out: DiffLine[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { out.push({ kind: 'same', text: a[i] }); i += 1; j += 1; }
        else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) { out.push({ kind: 'removed', text: a[i] }); i += 1; }
        else { out.push({ kind: 'added', text: b[j] }); j += 1; }
    }
    return [...out, ...a.slice(i).map((text): DiffLine => ({ kind: 'removed', text })), ...b.slice(j).map((text): DiffLine => ({ kind: 'added', text }))];
}

/** The lines of `after` against `before`: a longest common subsequence, or the trimmed middle when both are very long. Pure. */
export function diffLines(before: string, after: string): DiffLine[] {
    const a = before.split('\n');
    const b = after.split('\n');
    const { head, tail } = trimEdges(a, b);
    const same = (list: string[]) => list.map((text): DiffLine => ({ kind: 'same', text }));
    const midA = a.slice(head, a.length - tail);
    const midB = b.slice(head, b.length - tail);
    const middle = midA.length > MAX_LCS_LINES || midB.length > MAX_LCS_LINES
        ? [...midA.map((text): DiffLine => ({ kind: 'removed', text })), ...midB.map((text): DiffLine => ({ kind: 'added', text }))]
        : walkMiddle(midA, midB);
    return [...same(a.slice(0, head)), ...middle, ...same(a.slice(a.length - tail))];
}

type Shown = DiffLine | { kind: 'folded'; count: number };

/** The lines with a long stretch of unchanged ones folded away, leaving CONTEXT lines around each change. */
export function foldSame(lines: DiffLine[]): Shown[] {
    const keep = new Array<boolean>(lines.length).fill(false);
    lines.forEach((l, i) => {
        if (l.kind === 'same') return;
        for (let k = Math.max(0, i - CONTEXT); k <= Math.min(lines.length - 1, i + CONTEXT); k += 1) keep[k] = true;
    });
    const out: Shown[] = [];
    let folded = 0;
    lines.forEach((l, i) => {
        if (keep[i]) {
            if (folded) { out.push({ kind: 'folded', count: folded }); folded = 0; }
            out.push(l);
        } else folded += 1;
    });
    if (folded) out.push({ kind: 'folded', count: folded });
    return out;
}

/** The words a line of a look shows (a text node of the page), or null for a line that is markup. */
function wordsOf(line: string): string | null {
    const m = /^\s*"(.*)"$/.exec(line);
    return m ? m[1] : null;
}

/** The words of a look, in the order of the page: what a person reads on it. Pure. */
export function readableWords(snapshot: string): string[] {
    return snapshot.split('\n').map(wordsOf).filter((w): w is string => w !== null && w.trim() !== '');
}

export interface DiffSummary { removed: string[]; added: string[]; other: number }

/** Which words went, which came, and how many other lines differ (their markup, classes and styles). Pure. */
export function summarise(lines: DiffLine[]): DiffSummary {
    const out: DiffSummary = { removed: [], added: [], other: 0 };
    for (const l of lines) {
        if (l.kind === 'same') continue;
        const words = wordsOf(l.text);
        if (words === null) out.other += 1;
        else (l.kind === 'added' ? out.added : out.removed).push(words);
    }
    return out;
}

const MARK = { same: ' ', added: '+', removed: '-' } as const;
const TONE = { same: 'text-[var(--ui-text-subtle)]', added: 'text-[var(--ui-success)]', removed: 'text-[var(--ui-danger)]' } as const;

export default function SnapshotDiff({ before, after }: { before: string; after: string }) {
    const { t } = useTranslation();
    const all = diffLines(before, after);
    const lines = foldSame(all);
    if (!lines.some((l) => l.kind === 'added' || l.kind === 'removed')) {
        return <p className="text-xs text-[var(--ui-text-muted)]" data-testid="snapshot-same">{t('studio_tests.baseline_no_difference', 'There is no difference between the two looks.')}</p>;
    }
    const sum = summarise(all);
    const quote = (list: string[]) => list.slice(0, 5).map((w) => `“${w.slice(0, 80)}”`).join(', ');
    return (
        <div className="flex flex-col gap-2">
            <ul className="flex flex-col gap-0.5 text-xs text-[var(--ui-text)]" data-testid="snapshot-summary">
                {sum.removed.length ? <li>{t('studio_tests.diff_words_gone', 'Words that are gone: {words}', { words: quote(sum.removed) })}</li> : null}
                {sum.added.length ? <li>{t('studio_tests.diff_words_new', 'Words that are new: {words}', { words: quote(sum.added) })}</li> : null}
                {sum.other ? <li>{t('studio_tests.diff_other', '{count} other differences in how the screen is built (its parts, colours or spacing).', { count: sum.other })}</li> : null}
            </ul>
            <details className="text-xs">
                <summary className="cursor-pointer text-[var(--ui-text-muted)]">{t('studio_tests.diff_details', 'Show the lines that changed')}</summary>
                <pre className="mt-1 max-h-[24rem] overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] p-2 text-[11px] leading-snug" data-testid="snapshot-diff" aria-label={t('studio_tests.baseline_diff', 'What changed on the screen')}>
                    {lines.map((l, i) => (l.kind === 'folded'
                        ? <div key={i} className="text-[var(--ui-text-subtle)]">{t('studio_tests.baseline_folded', '… {count} lines that did not change …', { count: l.count })}</div>
                        : <div key={i} className={`whitespace-pre-wrap break-words ${TONE[l.kind]}`} data-line={l.kind}>{`${MARK[l.kind]} ${l.text}`}</div>))}
                </pre>
            </details>
        </div>
    );
}
