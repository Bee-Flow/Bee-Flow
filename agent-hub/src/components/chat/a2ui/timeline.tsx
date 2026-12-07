/**
 * The Bee Flow catalogue's Timeline: moments in order on a hairline rail, each with its time, a title and an optional
 * line of text. A moment's marker is its icon, or an open ring; nothing on the rail is filled with a colour.
 */
import { createElement } from 'react';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { a2uiIcon } from './icons';
import type { NodeProps } from './nodeProps';
import { evalProp, evalText, useA2uiEnv, type A2uiEnv, type NodeAt } from './renderEnv';

const MAX_ITEMS = 100;

interface Moment {
    time: string;
    title: string;
    text: string;
    icon: ReturnType<typeof a2uiIcon>;
}

function momentsOf(env: A2uiEnv, at: NodeAt, value: unknown): Moment[] {
    const items = evalProp(env, at, value);
    if (!Array.isArray(items)) return [];
    const out: Moment[] = [];
    for (const raw of items.slice(0, MAX_ITEMS)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const item = raw as Record<string, unknown>;
        const moment = {
            time: evalText(env, at, item.time),
            title: evalText(env, at, item.title),
            text: evalText(env, at, item.text),
            icon: a2uiIcon(evalProp(env, at, item.icon)),
        };
        if (moment.title || moment.text) out.push(moment);
    }
    return out;
}

export function A2uiTimeline({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const moments = momentsOf(env, at, c.items);
    if (moments.length === 0) return null;
    return (
        <ol {...shell.aria} data-a2ui="Timeline" className={cx('m-0 flex min-w-0 list-none flex-col p-0', shell.className)}>
            {moments.map((m, i) => (
                <li key={i} className="group relative grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 pb-5 last:pb-0">
                    <span aria-hidden="true" className="absolute bottom-0 left-[0.625rem] top-6 border-l border-[var(--ui-border)] group-last:hidden" />
                    <span aria-hidden="true" className="flex h-5 items-center justify-center text-[var(--ui-text-muted)]">
                        {m.icon
                            ? createElement(m.icon, { className: 'size-4' })
                            : <span className="size-2.5 rounded-full border-2 border-[var(--ui-border-strong)]" />}
                    </span>
                    <div className="flex min-w-0 flex-col gap-0.5">
                        {m.time && <span className={cx(TEXT_XS, 'flex h-5 items-center font-medium text-[var(--ui-text-muted)]')}>{m.time}</span>}
                        {m.title && <span className="min-w-0 break-words font-medium">{m.title}</span>}
                        {m.text && <p className={cx(TEXT_SM, 'm-0 min-w-0 break-words text-[var(--ui-text-muted)]')}>{m.text}</p>}
                    </div>
                </li>
            ))}
        </ol>
    );
}
