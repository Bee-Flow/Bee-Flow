/**
 * The chat home (redesign 5.1): one fixed greeting by time of day, the
 * composer, four fixed starter chips for the four things members ask for most,
 * then "Waiting for you" when something waits. The greeting is large and light
 * and the chips are one centred row of pills (GUI review 2026-11-30): the
 * composer is the one object on the page. No "Continue" list: the
 * recent chats are in the sidebar right beside it, and the same four rows
 * twice on one screen read as a mistake (GUI review R18).
 *
 * Nothing rotates: the greeting and the chips are the same on every visit, so
 * they can be learned. A chip opens the matching picker instead of pasting a
 * generic sentence: a file, a meeting, a template, or the start of an image
 * request. "Fill in a template" shows once there is a template to fill in.
 */
import { FilePen, FileText, ImagePlus, Mic, type LucideIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useVueView } from '@/ui/useVueView';
import ChatGreeting from './ChatGreeting';
import { ChatStarters, type StarterChipId, type StarterOptions } from './ChatHomeViews';

export type { StarterChipId } from './ChatHomeViews';

const ICONS: Record<StarterChipId, LucideIcon> = {
    document: FileText, meeting: Mic, template: FilePen, image: ImagePlus,
};

export interface ChatHomeProps extends StarterOptions {
    /** The person's display name; the greeting uses the first word. */
    userName?: string | null;
    /** The composer, rendered under the greeting. */
    children: ReactNode;
    /** The clock, for tests; the greeting is fixed per visit. */
    now?: () => Date;
}

export default function ChatHome({ userName, children, now, ...options }: ChatHomeProps) {
    const { t } = useTranslation();
    const prefix = useId() + '-';
    const starters = useVueView(() => ChatStarters(t, prefix, options));
    return (
        <div className="mx-auto flex w-full max-w-[760px] flex-col items-center gap-5 px-0 py-4" data-testid="chat-home">
            <svg width="0" height="0" className="absolute" aria-hidden="true">
                <defs>
                    {Object.entries(ICONS).map(([id, Icon]) => <Icon key={id} id={prefix + id} />)}
                </defs>
            </svg>
            <ChatGreeting name={userName} now={now} />
            <div className="w-full">{children}</div>
            <div ref={starters} className="contents" />
        </div>
    );
}
