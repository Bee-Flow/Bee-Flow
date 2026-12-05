/**
 * What the person sent with an `ask_user` card, drawn in their own message: the questions and the values they
 * chose, as a filled-in form. The text the AI read (a list of questions and answers) stays underneath, out of sight.
 */
import { Check } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { FormAnswers } from './askForm';

export default function FormAnswersBubble({ answers }: { answers: FormAnswers }) {
    const { t } = useTranslation();
    const rows = answers.answers;
    const single = rows.length === 1;
    return (
        <div data-testid="form-answers" className="not-prose flex min-w-0 flex-col gap-2">
            <p className={cx(TEXT_XS, 'm-0 flex items-center gap-1.5 font-medium opacity-75')}>
                <Check aria-hidden="true" strokeWidth={3} className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{single ? rows[0].label : (answers.title || t('chat_ask_form.filled_in', 'Filled in'))}</span>
            </p>
            {single ? (
                <p className={cx(TEXT_SM, 'm-0 font-medium break-words')}>{rows[0].display || <Skipped t={t} />}</p>
            ) : (
                <dl className="m-0 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5">
                    {rows.map(a => (
                        <div key={a.id} className="contents">
                            <dt className={cx(TEXT_SM, 'opacity-75 break-words')}>{a.label}</dt>
                            <dd className={cx(TEXT_SM, 'm-0 font-medium break-words whitespace-pre-line')}>{a.display || <Skipped t={t} />}</dd>
                        </div>
                    ))}
                </dl>
            )}
        </div>
    );
}

function Skipped({ t }: { t: (key: string, fallback: string) => string }) {
    return <span className="font-normal italic opacity-60">{t('chat_ask_form.skipped', 'not filled in')}</span>;
}
