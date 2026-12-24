import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useVueView } from '@/ui/useVueView';
import { dayPartOf } from './greeting';
import { Greeting } from './ChatHomeViews';

type Props = { name?: unknown; compact?: boolean; now?: () => Date };

/** The panel shares the home greeting. Only its available space differs. */
export default function ChatGreeting({ name, compact = false, now = () => new Date() }: Props) {
    const { t } = useTranslation();
    const [part] = useState(() => dayPartOf(now()));
    const host = useVueView(() => Greeting(t, part, name, compact));
    return <div ref={host} className="contents" />;
}
