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
import { useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { ListRow } from '@/ui/ListRow';
import { dayPartOf, firstNameOf, greetingFor } from './greeting';

export type StarterChipId = 'document' | 'meeting' | 'template' | 'image';

interface ChipDef {
    id: StarterChipId;
    icon: LucideIcon;
    key: string;
    en: string;
}

/** The chips, in this order; "Create an image" only where images can be made. */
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
    /** The clock, for tests; the greeting is fixed per visit. */
    now?: () => Date;
    /** False where no image model is set up for this person: no "Create an image" chip (ChatHomeConnected asks). */
    canCreateImage?: boolean;
    /** False where there is no template to fill in: no "Fill in a template" chip (ChatHomeConnected asks). */
    canFillTemplate?: boolean;
}

export default function ChatHome({ userName = null, children, onChip, disabledChips = [], disabledReason, waiting = [], now = () => new Date(), canCreateImage = true, canFillTemplate = true }: ChatHomeProps) {
    const { t } = useTranslation();
    // Read once per visit: the greeting does not change while the page is open.
    const [part] = useState(() => dayPartOf(now()));
    const chips = STARTER_CHIPS.filter((chip) => (chip.id !== 'image' || canCreateImage) && (chip.id !== 'template' || canFillTemplate));
    return (
        <div className="mx-auto flex w-full max-w-[760px] flex-col items-center gap-5 px-0 py-4" data-testid="chat-home">
            <h1 className="mb-2 text-center font-medium leading-[1.2] tracking-[-0.02em] text-[var(--ui-text)] [font-size:clamp(24px,5vw,34px)] [text-wrap:balance]">
                {greetingFor(t, part, firstNameOf(userName))}
                {' '}
                <span className="text-[var(--ui-text-subtle)]">{t('chat_state.greeting_ask', 'How can I help?')}</span>
            </h1>
            <div className="w-full">{children}</div>
            <ul className="m-0 flex w-full list-none flex-wrap justify-center gap-2 p-0" aria-label={t('chat_state.chips_label', 'Start with')}>
                {chips.map(chip => {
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
                                    'flex h-9 items-center gap-2 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3.5 text-[var(--ui-text)] transition-colors duration-[var(--ui-motion-fast)] pointer-coarse:h-11',
                                    'enabled:hover:bg-[var(--ui-bg-subtle)] disabled:cursor-not-allowed disabled:opacity-50',
                                    TEXT_MD, FOCUS_RING,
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
        </div>
    );
}
