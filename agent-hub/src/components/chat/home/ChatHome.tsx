/**
 * The chat home (redesign 5.1): one fixed greeting by time of day, the
 * composer, four fixed starter chips for the four things members ask for most,
 * then "Waiting for you" and "Continue" when there is something in them.
 *
 * Nothing rotates: the greeting and the chips are the same on every visit, so
 * they can be learned. A chip opens the matching picker instead of pasting a
 * generic sentence: a file, a meeting, a template, or the start of an image
 * request.
 */
import { FilePen, FileText, ImagePlus, Mic, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { ListRow } from '@/ui/ListRow';
import { dayPartOf, firstNameOf, greetingFor } from './greeting';

export type StarterChipId = 'document' | 'meeting' | 'template' | 'image';

interface ChipDef {
    id: StarterChipId;
    icon: LucideIcon;
    key: string;
    en: string;
}

/** The four chips, in this order, always. */
const STARTER_CHIPS: readonly ChipDef[] = [
    { id: 'document', icon: FileText, key: 'chat_state.chip_document', en: 'Ask about a document' },
    { id: 'meeting', icon: Mic, key: 'chat_state.chip_meeting', en: 'Summarise a meeting' },
    { id: 'template', icon: FilePen, key: 'chat_state.chip_template', en: 'Fill in a template' },
    { id: 'image', icon: ImagePlus, key: 'chat_state.chip_image', en: 'Create an image' },
];

/** One item that waits for the person (a Cowork approval, an assignment to review). */
interface WaitingItem {
    id: string;
    title: string;
    meta?: string;
    onOpen: () => void;
}

export interface ChatHomeProps {
    /** The person's display name; the greeting uses the first word. */
    userName?: string | null;
    /** The composer, rendered under the greeting. */
    children: ReactNode;
    onChip: (id: StarterChipId) => void;
    /** Chips that cannot work here (an incognito chat takes no files). */
    disabledChips?: readonly StarterChipId[];
    /** Why a disabled chip is off, as its tooltip. */
    disabledReason?: string;
    /** "Waiting for you": hidden while empty. */
    waiting?: readonly WaitingItem[];
    /** "Continue": the page's own section (recent chats), or nothing. */
    continueSection?: ReactNode;
    /** The clock, for tests; the greeting is fixed per visit. */
    now?: () => Date;
}

export default function ChatHome({ userName = null, children, onChip, disabledChips = [], disabledReason, waiting = [], continueSection = null, now = () => new Date() }: ChatHomeProps) {
    const { t } = useTranslation();
    // Read once per visit: the greeting does not change while the page is open.
    const [part] = useState(() => dayPartOf(now()));
    return (
        <div className="mx-auto flex w-full max-w-[760px] flex-col items-center gap-6 px-0 py-4 sm:py-8" data-testid="chat-home">
            <h1 className="text-center font-semibold tracking-[-0.02em] text-[var(--text-primary)] [font-size:clamp(22px,5vw,30px)]">
                {greetingFor(t, part, firstNameOf(userName))}
            </h1>
            <div className="w-full">{children}</div>
            <ul className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2" aria-label={t('chat_state.chips_label', 'Start with')}>
                {STARTER_CHIPS.map(chip => {
                    const off = disabledChips.includes(chip.id);
                    const Icon = chip.icon;
                    return (
                        <li key={chip.id}>
                            <button
                                type="button"
                                disabled={off}
                                title={off ? disabledReason : undefined}
                                onClick={() => onChip(chip.id)}
                                data-testid={`starter-chip-${chip.id}`}
                                className={cx(
                                    'flex min-h-[44px] w-full items-center gap-2.5 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3.5 text-left font-medium text-[var(--ui-text)] transition-colors',
                                    'enabled:hover:bg-[var(--ui-bg-subtle)] disabled:cursor-not-allowed disabled:opacity-50',
                                    TEXT_SM, FOCUS_RING,
                                )}
                            >
                                <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)]" />
                                <span>{t(chip.key, chip.en)}</span>
                            </button>
                        </li>
                    );
                })}
            </ul>
            {waiting.length > 0 && (
                <section aria-labelledby="chat-home-waiting" className="w-full" data-testid="chat-home-waiting">
                    <h2 id="chat-home-waiting" className={cx('mb-1 px-3 font-semibold text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('chat_state.home_waiting', 'Waiting for you')}
                    </h2>
                    <div className="flex flex-col">
                        {waiting.map(w => <ListRow key={w.id} title={w.title} meta={w.meta} onOpen={w.onOpen} />)}
                    </div>
                </section>
            )}
            {continueSection}
        </div>
    );
}
