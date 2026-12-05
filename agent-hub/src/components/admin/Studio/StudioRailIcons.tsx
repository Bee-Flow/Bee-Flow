// Studio's sections on the rail of the shut menu: the rows of StudioRail as icons, each with its name in a tooltip.
// A locked section is a signpost in the open menu (it says why); the rail has no room for the why and leaves it out.
import type { LucideIcon } from 'lucide-react';
import RailTooltip from '@/components/shell/sidebar/RailTooltip';
import { RAIL_ITEM, RAIL_ITEM_ACTIVE, RAIL_ITEM_IDLE } from '@/components/shell/sidebar/sidebarTokens';
import { useTranslation } from '@/hooks/useTranslation';
import type { RuntimeDescriptor } from '@/moduleRuntime/registry';
import { studioSectionLabel } from './studioNav';
import type { StudioAppDescriptor } from './studioRegistry';
import { STUDIO_START_SECTION as STUDIO_START } from './studioSections';

type RailSection = (StudioAppDescriptor | RuntimeDescriptor) & { locked?: string | null };

interface StudioRailIconsProps {
    sections: readonly RailSection[];
    activeSection: string | null;
    /** Start is a builder's dashboard; someone who has Studio for a section or two gets just those. */
    showStart: boolean;
    onNavigate: (page: string) => void;
}

function RailIcon({ label, Icon, active, testId, onClick }: { label: string; Icon?: LucideIcon; active: boolean; testId: string; onClick: () => void }) {
    if (!Icon) return null;
    return (
        <button type="button" onClick={onClick} aria-label={label} aria-current={active ? 'page' : undefined} data-testid={testId}
            className={`${RAIL_ITEM} relative ${active ? RAIL_ITEM_ACTIVE : RAIL_ITEM_IDLE}`}>
            <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
            <RailTooltip label={label} />
        </button>
    );
}

export default function StudioRailIcons({ sections, activeSection, showStart, onNavigate }: StudioRailIconsProps) {
    const { t, locale } = useTranslation();
    return (
        <>
            {showStart && (
                <RailIcon label={t(STUDIO_START.labelKey, STUDIO_START.labelFallback)} Icon={STUDIO_START.Icon} active={activeSection === STUDIO_START.id}
                    testId={`rail-icon-${STUDIO_START.id}`} onClick={() => onNavigate(`studio/${STUDIO_START.urlSegment}`)} />
            )}
            {sections.filter((section) => !section.locked).map((section) => (
                <RailIcon key={section.id} label={studioSectionLabel(section, t, locale)} Icon={section.Icon} active={activeSection === section.id}
                    testId={`rail-icon-${section.id}`} onClick={() => onNavigate(`studio/${section.urlSegment}`)} />
            ))}
        </>
    );
}
