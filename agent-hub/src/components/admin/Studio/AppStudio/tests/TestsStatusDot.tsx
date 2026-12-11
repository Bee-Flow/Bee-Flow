/**
 * The dot beside the save status: red when a test fails, green when every test passes, hollow
 * when some did not run since they were saved; nothing for an app without tests. A click opens
 * the Tests view. It reads the same list as the view, so a run or an AI turn moves it at once.
 */
import useTranslation from '@/hooks/useTranslation';
import { testsApi, useAppTests } from './testsApi';
import type { TestsApi } from './testsApi';
import { dotOf } from './testsModel';
import type { TestsDot } from './testsModel';

const DOT_CLASS: Record<Exclude<TestsDot, null>, string> = {
    failed: 'bg-[var(--ui-danger)]',
    passed: 'bg-[var(--ui-success)]',
    unknown: 'border border-[var(--ui-text-subtle)] bg-transparent',
};

const DOT_WORD: Record<Exclude<TestsDot, null>, [string, string]> = {
    failed: ['studio_tests.dot_failed', 'A test fails'],
    passed: ['studio_tests.dot_passed', 'All tests pass'],
    unknown: ['studio_tests.dot_unknown', 'Tests not run since the last change'],
};

export default function TestsStatusDot({ appId, onOpen, disabled = false, api = testsApi }: { appId: string; onOpen: () => void; disabled?: boolean; api?: TestsApi }) {
    const { t } = useTranslation();
    const q = useAppTests(api, appId);
    const dot = dotOf(q.data?.tests);
    if (!dot) return null;
    const [key, english] = DOT_WORD[dot];
    const word = t(key, english);
    return (
        <button
            type="button"
            className="grid size-5 shrink-0 place-items-center rounded-full hover:bg-[var(--bg-tertiary)]"
            aria-label={word}
            title={word}
            data-testid="tests-status-dot"
            data-dot={dot}
            disabled={disabled}
            onClick={onOpen}
        >
            <span aria-hidden="true" className={`size-2 rounded-full ${DOT_CLASS[dot]}`} />
        </button>
    );
}
