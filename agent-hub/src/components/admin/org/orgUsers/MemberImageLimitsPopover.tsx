import { useRef, useState } from 'react';
import { ImageIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import useOutsideDismiss from '@/hooks/useOutsideDismiss';
import { hasImageLimits } from '@/utils/imageLimits';
import ImageLimitsEditor from '../imageLimits/ImageLimitsEditor';
import type { OrgMember } from '../useOrgDirectory';
import type { OrgMemberRoles } from '../useOrgMemberRoles';
import { cx, FOCUS_RING } from '@/ui/cx';

/**
 * A member's own image limits behind one icon on their row (four inputs do
 * not fit in the row itself). The icon is filled in when the member has a
 * limit of their own.
 */
export default function MemberImageLimitsPopover({ member: u, memberRoles }: { member: OrgMember; memberRoles: OrgMemberRoles }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useOutsideDismiss(ref, () => setOpen(false), { enabled: open });
    const label = t('image_limits.user_label', 'Image limits');
    const hasOwn = hasImageLimits(u.imageLimits);
    return (
        <div ref={ref} className="relative">
            {/* Hand-built: it carries aria-expanded and a tone for "has own limits", which IconButton does not. */}
            <button
                type="button"
                onClick={() => setOpen(o => !o)}
                title={label}
                aria-label={label}
                aria-expanded={open}
                className={cx(
                    'inline-flex size-[var(--ui-height-control-sm)] items-center justify-center rounded-[var(--ui-radius-md)] transition-colors hover:bg-[var(--ui-bg-subtle)]',
                    hasOwn ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]',
                    FOCUS_RING,
                )}
            >
                <ImageIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
            {open && (
                <div className="absolute right-0 top-full z-50 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 shadow-[var(--ui-shadow-float)]">
                    <ImageLimitsEditor
                        value={u.imageLimits}
                        label={label}
                        hint={t('image_limits.user_hint', "This person's own limits. An empty window uses their groups (the most generous one), then the organisation's default. 0 lifts the limit for them.")}
                        onSave={limits => memberRoles.handleUpdateUserImageLimits(u.id, limits)}
                    />
                </div>
            )}
        </div>
    );
}
