/** @jsxImportSource vue */
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { IconUse } from '@/ui/IconUse';
import { firstNameOf, greetingFor, type DayPart } from './greeting';

export function Greeting(t: TranslateFn, part: DayPart, name: unknown, compact: boolean) {
    const heading = compact
        ? 'mb-3 text-center font-medium leading-[1.25] tracking-[-0.02em] text-[var(--ui-text)] [font-size:clamp(20px,4.2vw,30px)] [overflow-wrap:anywhere] [text-wrap:balance]'
        : 'mb-2 text-center font-medium leading-[1.2] tracking-[-0.02em] text-[var(--ui-text)] [font-size:clamp(24px,5vw,34px)] [text-wrap:balance]';
    return (
        <h1 class={heading}>
            {greetingFor(t, part, firstNameOf(name))}
            {' '}
            <span class="text-[var(--ui-text-subtle)]">{t('chat_state.greeting_ask', 'How can I help?')}</span>
        </h1>
    );
}

export type StarterChipId = 'document' | 'meeting' | 'template' | 'image';

interface ChipDef {
    id: StarterChipId;
    key: string;
    en: string;
}

/** The chips, in this order; "Create an image" only where images can be made. */
const STARTER_CHIPS: readonly ChipDef[] = [
    { id: 'document', key: 'chat_state.chip_document', en: 'Ask about a document' },
    { id: 'meeting', key: 'chat_state.chip_meeting', en: 'Summarise a meeting' },
    { id: 'template', key: 'chat_state.chip_template', en: 'Fill in a template' },
    { id: 'image', key: 'chat_state.chip_image', en: 'Create an image' },
];

/** One item that waits for the person (a Cowork approval, an assignment to review). */
interface WaitingItem {
    id: string;
    title: string;
    meta?: string;
    onOpen: () => void;
}

export interface StarterOptions {
    onChip: (id: StarterChipId) => void;
    /** Chips that cannot work here (an incognito chat takes no files). */
    disabledChips?: readonly StarterChipId[];
    /** Why a disabled chip is off, as its tooltip. */
    disabledReason?: string;
    /** "Waiting for you": hidden while empty. */
    waiting?: readonly WaitingItem[];
    /** False where no image model is set up for this person: no "Create an image" chip (ChatHomeConnected asks). */
    canCreateImage?: boolean;
    /** False where there is no template to fill in: no "Fill in a template" chip (ChatHomeConnected asks). */
    canFillTemplate?: boolean;
}

export function ChatStarters(t: TranslateFn, prefix: string, {
    onChip, disabledChips = [], disabledReason, waiting = [], canCreateImage = true, canFillTemplate = true,
}: StarterOptions) {
    const chips = STARTER_CHIPS.filter((chip) => (chip.id !== 'image' || canCreateImage) && (chip.id !== 'template' || canFillTemplate));
    return (
        <>
            <ul class="m-0 flex w-full list-none flex-wrap justify-center gap-2 p-0" aria-label={t('chat_state.chips_label', 'Start with')}>
                {chips.map(chip => {
                    const off = disabledChips.includes(chip.id);
                    return (
                        <li key={chip.id}>
                            <button
                                type="button"
                                disabled={off}
                                title={off ? disabledReason : undefined}
                                onClick={() => onChip(chip.id)}
                                data-testid={`starter-chip-${chip.id}`}
                                class={cx(
                                    'flex h-9 items-center gap-2 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3.5 text-[var(--ui-text)] transition-colors duration-[var(--ui-motion-fast)] pointer-coarse:h-11',
                                    'enabled:hover:bg-[var(--ui-bg-subtle)] disabled:cursor-not-allowed disabled:opacity-50',
                                    TEXT_MD, FOCUS_RING,
                                )}
                            >
                                {IconUse({ id: prefix + chip.id, class: 'size-4 shrink-0 text-[var(--ui-text-muted)]' })}
                                <span>{t(chip.key, chip.en)}</span>
                            </button>
                        </li>
                    );
                })}
            </ul>
            {waiting.length > 0 && (
                <section aria-labelledby="chat-home-waiting" class="w-full" data-testid="chat-home-waiting">
                    <h2 id="chat-home-waiting" class={cx('mb-1 px-3 font-semibold text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('chat_state.home_waiting', 'Waiting for you')}
                    </h2>
                    <div class="flex flex-col">
                        {waiting.map(item => (
                            <button
                                key={item.id}
                                type="button"
                                onClick={item.onOpen}
                                aria-label={item.title}
                                class={cx(
                                    'flex flex-col justify-center rounded-[var(--ui-radius-md)] px-3 py-2 text-left transition-colors hover:bg-[var(--ui-bg-subtle)]',
                                    item.meta ? 'min-h-[var(--ui-height-row-2)]' : 'min-h-[var(--ui-height-row)]',
                                    FOCUS_RING,
                                )}
                            >
                                <span class={cx('w-full truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{item.title}</span>
                                {item.meta && <span data-row-meta="" class={cx('w-full truncate text-[var(--ui-text-subtle)]', TEXT_XS)}>{item.meta}</span>}
                            </button>
                        ))}
                    </div>
                </section>
            )}
        </>
    );
}
