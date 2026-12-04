import { AlertTriangle, Info } from 'lucide-react';

import { cx, TEXT_MD } from '@/ui/cx';

/**
 * A standing risk note inside a card, drawn like the kit Banner (the same
 * soft tint, icon and type size) but WITHOUT its live-region role: these
 * notes describe a lasting condition, they were never announced, and a
 * status region on every one of them would make a screen reader repeat
 * them and crowd out the real status messages on the pane.
 */
export default function RiskNote({ tone = 'warning', children }: { tone?: 'warning' | 'info'; children: string }) {
    const Icon = tone === 'warning' ? AlertTriangle : Info;
    return (
        <div
            className={cx(
                'flex items-start gap-3 rounded-[var(--ui-radius-md)] px-4 py-2 text-[var(--ui-text)]',
                tone === 'warning' ? 'bg-[var(--ui-warning-soft)]' : 'bg-[var(--ui-info-soft)]',
                TEXT_MD,
            )}
        >
            <Icon aria-hidden="true" className={cx('size-4 shrink-0 mt-0.5', tone === 'warning' ? 'text-[var(--ui-warning)]' : 'text-[var(--ui-info)]')} />
            <p className="m-0 min-w-0 flex-1">{children}</p>
        </div>
    );
}
