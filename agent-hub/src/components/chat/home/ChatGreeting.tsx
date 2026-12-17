import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { dayPartOf, firstNameOf, greetingFor } from './greeting';

type Props = { name?: unknown; compact?: boolean; now?: () => Date };

/** The panel shares the home greeting. Only its available space differs. */
export default function ChatGreeting({ name, compact = false, now = () => new Date() }: Props) {
    const { t } = useTranslation();
    const [part] = useState(() => dayPartOf(now()));
    const heading = compact
        ? 'mb-3 text-center font-medium leading-[1.25] tracking-[-0.02em] text-[var(--ui-text)] [font-size:clamp(20px,4.2vw,30px)] [overflow-wrap:anywhere] [text-wrap:balance]'
        : 'mb-2 text-center font-medium leading-[1.2] tracking-[-0.02em] text-[var(--ui-text)] [font-size:clamp(24px,5vw,34px)] [text-wrap:balance]';
    return (
        <h1 className={heading}>
            {greetingFor(t, part, firstNameOf(name))}
            {' '}
            <span className="text-[var(--ui-text-subtle)]">{t('chat_state.greeting_ask', 'How can I help?')}</span>
        </h1>
    );
}
