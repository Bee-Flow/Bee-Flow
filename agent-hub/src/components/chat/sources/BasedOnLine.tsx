/**
 * "Based on: Planning.docx, Begroting.xlsx" under an answer: the files of the
 * chat Bee had in front of it for this answer. A name opens the Sources drawer
 * at that file; without a drawer to open the names are plain text.
 */
import { Fragment } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';

export interface BasedOnLineProps {
    names: readonly string[];
    onOpen?: ((name: string) => void) | null;
}

export default function BasedOnLine({ names, onOpen = null }: BasedOnLineProps) {
    const { t } = useTranslation();
    if (names.length === 0) return null;
    return (
        <p className={cx('mt-2 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="answer-based-on">
            <span>{t('chat_state.based_on', 'Based on:')} </span>
            {names.map((name, i) => (
                <Fragment key={name}>
                    {i > 0 && ', '}
                    {onOpen ? (
                        <button
                            type="button"
                            onClick={() => onOpen(name)}
                            className={cx('rounded-[var(--ui-radius-sm)] font-medium text-[var(--ui-text)] underline-offset-2 hover:underline', FOCUS_RING)}
                        >
                            {name}
                        </button>
                    ) : (
                        <span className="font-medium text-[var(--ui-text)]">{name}</span>
                    )}
                </Fragment>
            ))}
        </p>
    );
}
