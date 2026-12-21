import QuestionsCard from '@/components/automation/Builder/chat/QuestionsCard';
import type { BuilderQuestion } from '@/components/automation/Builder/chat/QuestionsCard';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import ApprovalNotice from './ApprovalNotice';
import { containsSource } from './conversationCopy';

function displayPath(path: string, t: TranslateFn): string {
    if (path === 'text') return t('studio_conversation.text_path', 'Visible text');
    if (path.startsWith('vars.')) return t('studio_conversation.value_path', 'Value · {path}', { path: path.slice(5) });
    const output = /^steps\[(\d+)\]\.output\.(.+)$/.exec(path);
    if (!output) return path;
    return t('studio_conversation.step_path', 'Step {step} · {path}', { step: Number(output[1]) + 1, path: output[2] });
}

function displayValue(value: string, t: TranslateFn) {
    if (value === 'isNotEmpty') return t('studio_conversation.test_empty', 'Must have a value');
    if (value === '(nothing)') return t('studio_conversation.test_remove', 'No expectation');
    return value;
}

function needsClarification(q: BuilderQuestion & { incomplete?: true }) {
    if (q.incomplete) return true;
    if (containsSource(q.prompt) || containsSource(q.header)) return true;
    if (q.options.some(o => typeof o !== 'string' || containsSource(o))) return true;
    return q.changes?.some(c => [c.test, c.path, c.before, c.after].some(containsSource));
}

interface Props {
    questions: BuilderQuestion[];
    busy: boolean;
    discuss: () => void;
    onAnswer: (text: string) => void;
}

/** Test expectations retain both sides of each change. Only presentation changes.
 * The original question and choices still drive the approval protocol. */
export default function ReviewQuestions({ questions, busy, discuss, onAnswer }: Props) {
    const { t } = useTranslation();
    if (questions.some(needsClarification)) return <ApprovalNotice discuss={discuss} disabled={busy} />;
    const shown = questions.map(q => ({
        ...q,
        changes: q.changes?.map(c => ({
            test: c.test, path: displayPath(c.path, t),
            before: displayValue(c.before, t), after: displayValue(c.after, t),
        })),
    }));
    return <QuestionsCard questions={shown} running={busy} onAnswer={onAnswer} />;
}
