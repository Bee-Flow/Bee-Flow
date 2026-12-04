import { cx, TEXT_SM } from '@/ui/cx';

/**
 * The heading of one section of the Look editor: a 16 px semibold h2 (the page
 * title above is the frame's h1) and one muted line that says what it sets.
 * The id names the section for its `aria-labelledby`.
 */
export default function LookSectionHeader({ id, title, description }: { id: string; title: string; description?: string }) {
    return (
        <header className="mb-4">
            <h2 id={id} className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                {title}
            </h2>
            {description && <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</p>}
        </header>
    );
}
