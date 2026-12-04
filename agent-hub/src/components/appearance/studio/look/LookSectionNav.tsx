import { useTranslation } from '@/hooks/useTranslation';
import { ROW_ACTIVE, ROW_IDLE } from '@/components/shell/sidebar/sidebarTokens';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';

/**
 * LookSectionNav — the table of contents of the Look editor. Highlights the
 * section currently in view (set by the parent via IntersectionObserver) and
 * scrolls to a section when clicked.
 *
 * Vertical, it is a run of sub-rows under "Look" in the Appearance sidebar (the
 * rows of SectionNav, indented); below 1100px the editor renders it
 * horizontally above its content.
 */
interface Props {
    sections: { id: string; label: string }[];
    activeId: string;
    onJump: (id: string) => void;
    orientation?: 'vertical' | 'horizontal';
    /** Vertical only: indent the rows as sub-rows of "Look" in the Appearance sidebar. */
    inset?: boolean;
}

export default function LookSectionNav({ sections, activeId, onJump, orientation = 'vertical', inset = false }: Props) {
    const { t } = useTranslation();
    const isVertical = orientation === 'vertical';
    return (
        <nav
            aria-label={t('appearance.look_section_nav_look_editor_sections', 'Look editor sections')}
            className={isVertical ? 'shrink-0' : 'w-full shrink-0 overflow-x-auto border-b border-[var(--ui-border)] px-4 py-2'}
        >
            <ul className={cx('m-0 list-none p-0', isVertical ? 'flex flex-col gap-0.5' : 'flex items-center gap-1 whitespace-nowrap')}>
                {sections.map((s) => {
                    const active = activeId === s.id;
                    return (
                        <li key={s.id}>
                            <button
                                type="button"
                                onClick={() => onJump(s.id)}
                                aria-current={active ? 'true' : undefined}
                                className={cx(
                                    'block w-full rounded-[var(--ui-radius-md)] text-left transition-colors',
                                    isVertical ? cx('py-1.5 pr-3', inset ? 'pl-9' : 'pl-3', TEXT_MD) : cx('px-2.5 py-1', TEXT_SM),
                                    active ? cx(ROW_ACTIVE, 'font-medium text-[var(--ui-text)]') : cx(ROW_IDLE, 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'),
                                    FOCUS_RING,
                                )}
                            >
                                {s.label}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
