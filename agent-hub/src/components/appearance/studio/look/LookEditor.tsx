import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import LookSectionNav from './LookSectionNav';
import LookPreview from './preview/LookPreview';
import SaveBar from './SaveBar';
import AccentSection from './sections/AccentSection';
import AccessSection from './sections/AccessSection';
import AdvancedGlassDisclosure from './sections/AdvancedGlassDisclosure';
import GlassSection from './sections/GlassSection';
import PresetSection from './sections/PresetSection';
import RadiusSection from './sections/RadiusSection';
import TypographySection from './sections/TypographySection';
import WallpaperSection from './sections/WallpaperSection';
import { useLookForm, SECTION_IDS } from './useLookForm';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/shared/Spinner';
import { cx, TEXT_MD } from '@/ui/cx';

const SPLIT_VIEWPORT_PX = 1100;

interface NavSection {
    id: string;
    labelKey: string;
    label: string;
}

const NAV_SECTIONS: NavSection[] = [
    { id: SECTION_IDS.preset,     labelKey: 'appearance.preset_preset', label: 'Preset' },
    { id: SECTION_IDS.accent,     labelKey: 'appearance.look_nav_accent', label: 'Accent' },
    { id: SECTION_IDS.wallpaper,  labelKey: 'appearance.wallpaper_wallpaper', label: 'Wallpaper' },
    { id: SECTION_IDS.glass,      labelKey: 'appearance.glass_glass', label: 'Glass' },
    { id: SECTION_IDS.typography, labelKey: 'appearance.typography_typography', label: 'Typography' },
    { id: SECTION_IDS.radius,     labelKey: 'appearance.look_nav_radius', label: 'Radius' },
    { id: SECTION_IDS.access,     labelKey: 'appearance.look_nav_access', label: 'Access' },
    { id: SECTION_IDS.advanced,   labelKey: 'appearance.look_nav_advanced', label: 'Advanced' },
];

/**
 * LookEditor — the single-page editor that absorbs Theme + Wallpaper. Owns no
 * state directly; `useLookForm` provides the draft + actions, and the section
 * components are stateless renderers driven by `form` / `setForm`.
 *
 * Layout:
 *   ≥1100px: [ scrollable sections | sticky preview rail ], the section nav
 *            rendered into `navSlot` (the Appearance sidebar, under "Look"),
 *            or as a left column when there is no slot;
 *   <1100px: [ horizontal pill nav above scrollable sections, no preview rail ]
 *
 * Active section highlight uses an IntersectionObserver — the section whose
 * top is closest to the scroll container's top wins.
 */
interface LookEditorProps {
    navSlot?: HTMLElement | null;
    /** false under a frame that already draws the page heading (the admin dashboard): the description stays, the "Look" title goes. */
    titled?: boolean;
}

/** The section's header: the description always, the "Look" title only where no frame above draws the heading. */
function LookHeader({ titled }: { titled?: boolean }) {
    const { t } = useTranslation();
    return (
        <header>
            {titled !== false && (
                <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                    {t('appearance.look_editor_look', 'Look')}
                </h2>
            )}
            <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('appearance.look_editor_set_the_look_that_everyone_in_your', 'Set the look that everyone on this server sees by default. Changes preview live in the pane on the right.')}
            </p>
        </header>
    );
}

export default function LookEditor({ navSlot = null, titled }: LookEditorProps) {
    const { t } = useTranslation();
    const { form, setForm, dirty, saving, loading, error, save, discard, reload, draftPayload } = useLookForm();

    const wide = useViewportWide(SPLIT_VIEWPORT_PX);
    const scrollRef = useRef<HTMLDivElement>(null);
    const [activeSectionId, setActiveSectionId] = useState(NAV_SECTIONS[0].id);
    const sectionIds = useMemo(() => NAV_SECTIONS.map((s: NavSection) => s.id), []);
    const isGlassPreset = form?.preset === 'glass' || form?.preset === 'glass-dark';

    // Active-section tracking via IntersectionObserver against the scroll
    // container. The root is the scroll container so anchored thresholds line
    // up with the actual viewport an admin sees.
    useEffect(() => {
        const root = scrollRef.current;
        if (!root) return undefined;
        const observers: IntersectionObserver[] = [];
        sectionIds.forEach((id: string) => {
            const el = document.getElementById(id);
            if (!el) return;
            const io = new IntersectionObserver(
                (entries: IntersectionObserverEntry[]) => {
                    entries.forEach((entry: IntersectionObserverEntry) => {
                        if (entry.isIntersecting) setActiveSectionId(id);
                    });
                },
                {
                    root,
                    // Wide top margin so the section "active" tag flips just before
                    // it scrolls past the top, matching where the eye lands.
                    rootMargin: '-25% 0px -65% 0px',
                    threshold: 0,
                },
            );
            io.observe(el);
            observers.push(io);
        });
        return () => observers.forEach((io: IntersectionObserver) => io.disconnect());
    }, [sectionIds, isGlassPreset]);

    const jumpTo = (id: string) => {
        const el = document.getElementById(id);
        if (!el || !scrollRef.current) return;
        // scrollIntoView with `block: start` would scroll the page; we want only
        // the editor container to scroll. Compute the offset manually.
        const top = el.offsetTop - 16;
        scrollRef.current.scrollTo({ top, behavior: 'smooth' });
    };

    if (loading || !form) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spinner size="sm" />
            </div>
        );
    }

    const navSections = NAV_SECTIONS
        .filter((s: NavSection) => isGlassPreset || (s.id !== SECTION_IDS.glass && s.id !== SECTION_IDS.advanced))
        .map((s: NavSection) => ({ id: s.id, label: t(s.labelKey, s.label) }));

    const sectionPanel = (
        <div className="max-w-3xl space-y-10 p-6 md:p-8">
            <LookHeader titled={titled} />

            <PresetSection form={form} setForm={setForm} saving={saving} />
            <AccentSection form={form} setForm={setForm} saving={saving} />
            <WallpaperSection form={form} setForm={setForm} saving={saving} />
            {isGlassPreset && <GlassSection form={form} setForm={setForm} saving={saving} />}
            <TypographySection form={form} setForm={setForm} saving={saving} />
            <RadiusSection form={form} setForm={setForm} saving={saving} />
            <AccessSection form={form} setForm={setForm} saving={saving} />
            {isGlassPreset && <AdvancedGlassDisclosure form={form} setForm={setForm} saving={saving} />}
        </div>
    );

    return (
        <div className="flex h-full">
            {wide && navSlot && createPortal(<LookSectionNav sections={navSections} activeId={activeSectionId} onJump={jumpTo} orientation="vertical" inset />, navSlot)}
            {wide && !navSlot && (
                <div className="w-44 shrink-0 overflow-y-auto border-r border-[var(--ui-border)] py-2 pr-2">
                    <LookSectionNav sections={navSections} activeId={activeSectionId} onJump={jumpTo} orientation="vertical" />
                </div>
            )}

            <div className="flex min-w-0 flex-1 flex-col">
                {!wide && (
                    <LookSectionNav sections={navSections} activeId={activeSectionId} onJump={jumpTo} orientation="horizontal" />
                )}
                <div
                    ref={scrollRef}
                    className="flex-1 overflow-y-auto"
                >
                    {sectionPanel}
                </div>
                <SaveBar
                    dirty={dirty}
                    saving={saving}
                    error={error}
                    onSave={save}
                    onDiscard={discard}
                    onReload={reload}
                />
            </div>

            {wide && (
                <div className="h-full w-[480px] shrink-0">
                    <LookPreview draftPayload={draftPayload} />
                </div>
            )}
        </div>
    );
}

function useViewportWide(threshold: number) {
    const [wide, setWide] = useState(() =>
        typeof window === 'undefined' ? true : window.innerWidth >= threshold,
    );
    useEffect(() => {
        const onResize = () => setWide(window.innerWidth >= threshold);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, [threshold]);
    return wide;
}
