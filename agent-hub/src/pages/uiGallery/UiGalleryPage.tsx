import { useState } from 'react';
import { Lock } from 'lucide-react';
import { PortalRoot } from '@/components/shared/portalRoot';
import { useTranslation } from '@/hooks/useTranslation';
import { EmptyState } from '@/ui/EmptyState';
import { isPlatformAdmin } from '@/utils/adminAccess';
import { UiGallerySamples } from './UiGallerySamples';

/**
 * /app/ui-gallery: every building block of src/ui/ in Light, Dark and High
 * contrast, side by side, for whoever builds or reviews the interface.
 * Platform administrators and a development build only; everyone else gets
 * a sentence that says who can open it.
 *
 * Each column sets its own data-theme (and data-contrast), which is where the
 * --ui-* tokens are defined (src/ui/tokens.css), so the three looks render at
 * once whatever the page itself uses. A dialog or drawer opened in a column
 * mounts inside it (PortalRoot) and keeps that column's look.
 */
interface Look {
    id: 'light' | 'dark' | 'contrast' | 'contrast-dark';
    theme: 'light' | 'dark';
    contrast: boolean;
    labelKey: string;
    label: string;
}

const LOOKS: readonly Look[] = [
    { id: 'light', theme: 'light', contrast: false, labelKey: 'ui_kit.appearance.light', label: 'Light' },
    { id: 'dark', theme: 'dark', contrast: false, labelKey: 'ui_kit.appearance.dark', label: 'Dark' },
    { id: 'contrast', theme: 'light', contrast: true, labelKey: 'ui_kit.appearance.high_contrast', label: 'High contrast' },
    { id: 'contrast-dark', theme: 'dark', contrast: true, labelKey: 'ui_kit.gallery.contrast_dark', label: 'High contrast, dark' },
];

function LookColumn({ look }: { look: Look }) {
    const { t } = useTranslation();
    const [host, setHost] = useState<HTMLElement | null>(null);
    return (
        <section
            ref={setHost}
            data-theme={look.theme}
            data-contrast={look.contrast ? 'high' : undefined}
            aria-labelledby={`ui-gallery-${look.id}`}
            className="relative min-w-0 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-app)] p-4 text-[var(--ui-text)] sm:p-6"
        >
            <h2 id={`ui-gallery-${look.id}`} className="mb-4 text-[length:var(--ui-text-xl)] font-semibold leading-[var(--ui-leading-xl)]">
                {t(look.labelKey, look.label)}
            </h2>
            <PortalRoot.Provider value={host}>
                <UiGallerySamples idPrefix={`ui-gallery-${look.id}`} />
            </PortalRoot.Provider>
        </section>
    );
}

/** `allowed` decides when given (tests); otherwise developers and platform administrators may open the gallery. */
export default function UiGalleryPage({ allowed: given, user }: { allowed?: boolean; user?: Parameters<typeof isPlatformAdmin>[0] }) {
    const allowed = given ?? (import.meta.env.DEV || isPlatformAdmin(user));
    const { t } = useTranslation();
    if (!allowed) {
        return (
            <EmptyState
                icon={Lock}
                message={t('ui_kit.gallery.not_allowed', 'Only platform administrators can open the component gallery.')}
            />
        );
    }
    return (
        <main className="h-full overflow-y-auto bg-[var(--ui-bg-app)] px-4 py-6 sm:px-8 sm:py-8">
            <header className="mb-6 max-w-[720px]">
                <h1 className="text-[length:var(--ui-text-2xl)] font-semibold leading-[var(--ui-leading-2xl)] text-[var(--ui-text)]">
                    {t('ui_kit.gallery.title', 'Component gallery')}
                </h1>
                <p className="mt-1 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] text-[var(--ui-text-muted)]">
                    {t('ui_kit.gallery.intro', 'Every building block of the member interface, in Light, Dark and High contrast. Only platform administrators and developers see this page.')}
                </p>
            </header>
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                {LOOKS.map((look) => <LookColumn key={look.id} look={look} />)}
            </div>
        </main>
    );
}
