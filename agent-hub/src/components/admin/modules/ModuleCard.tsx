import { AlertTriangle, Bug, Check, Download, Globe, Inbox, Loader2, Mic, Package, Shield, Target, Trash2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { AdminModule, ModuleCapability, ModuleRequirement } from '@/api/queries/modules.types';
import { CHIP_SUCCESS, CHIP_WARNING, DOT_LIVE, DOT_WARN } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import { Tag } from '@/ui/Tag';

interface ModuleCardProps {
    module: AdminModule;
    onImport: (module: AdminModule) => void;
    onRemoveRequest: (module: AdminModule) => void;
    busy?: boolean;
}

/** A quiet label over a block of the card: sentence case, 12 px. */
const GROUP_LABEL = cx('mb-1 font-medium text-[var(--ui-text-subtle)]', TEXT_XS);

// module.icon arrives as a free-form string: an emoji, a lucide name from the
// server catalog (e.g. 'shield' for Security Scan), or something we may not
// know. Render short pictographic strings as-is, map known lucide names, and
// fall back to Package so an unrecognised icon never breaks the card.
const NAMED_ICONS: Record<string, LucideIcon> = { shield: Shield, globe: Globe, inbox: Inbox, target: Target, mic: Mic, bug: Bug, package: Package };

function ModuleIcon({ icon }: { icon?: string | null }) {
    if (icon && icon.length <= 4 && /\p{Extended_Pictographic}/u.test(icon)) {
        return <span className="text-2xl leading-none">{icon}</span>;
    }
    const Glyph = NAMED_ICONS[String(icon || '').toLowerCase()] || Package;
    return <Glyph className="size-6 text-[var(--ui-text-muted)]" strokeWidth={1.75} />;
}

/** The footer: Active and Remove once imported, else Import (disabled, with the reason, while a requirement is unmet). */
function ModuleCardFooter({ module, onImport, onRemoveRequest, busy }: ModuleCardProps) {
    const { t } = useTranslation();
    if (module.status === 'imported') {
        return (
            <div className="flex items-center gap-2">
                <span className={cx('flex items-center gap-1.5 font-medium text-[var(--ui-success)]', TEXT_SM)}>
                    <span className={DOT_LIVE} /> {t('modules.active', 'Active')}
                </span>
                <div className="flex-1" />
                <IconButton
                    icon={busy ? Loader2 : Trash2}
                    size="sm"
                    label={t('modules.remove')}
                    onClick={() => onRemoveRequest(module)}
                    disabled={busy}
                    className={cx('enabled:hover:text-[var(--ui-danger)]', busy && '[&_svg]:animate-spin')}
                />
            </div>
        );
    }
    if (module.requirementsMet) {
        return (
            <Button variant="secondary" icon={Download} busy={busy} onClick={() => onImport(module)} className="w-full">
                {busy ? t('modules.importing') : t('modules.import')}
            </Button>
        );
    }
    return (
        <>
            <Button variant="secondary" icon={Download} disabled className="w-full">
                {t('modules.import')}
            </Button>
            <p className={cx('mt-2 flex items-center gap-1 text-[var(--ui-warning)]', TEXT_SM)}>
                <AlertTriangle className="size-4 shrink-0" aria-hidden="true" /> {t('modules.requirements_blocked')}
            </p>
        </>
    );
}

export default function ModuleCard({ module, onImport, onRemoveRequest, busy }: ModuleCardProps) {
    const { t } = useTranslation();
    const imported = module.status === 'imported';
    const requirements = module.requirements || [];
    const capabilities = module.capabilities || [];

    return (
        <div className="relative flex flex-col gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4">
            {/* Status badge */}
            {imported ? (
                <div className="absolute right-3 top-3">
                    <span className={CHIP_SUCCESS}>
                        <Check className="size-3" aria-hidden="true" /> {t('modules.badge_imported')}
                    </span>
                </div>
            ) : !module.requirementsMet ? (
                <div className="absolute right-3 top-3">
                    <span className={CHIP_WARNING}>
                        <AlertTriangle className="size-3" aria-hidden="true" /> {t('modules.badge_requirements_unmet')}
                    </span>
                </div>
            ) : null}

            {/* Icon + name + category */}
            <div className="flex items-start gap-3 pr-24">
                <ModuleIcon icon={module.icon} />
                <div className="min-w-0">
                    <h2 className={cx('m-0 truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                        {module.name}
                    </h2>
                    <div className="mt-1 flex items-center gap-1.5">
                        {module.category && <Tag label={module.category} />}
                        {module.version && (
                            <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>v{module.version}</span>
                        )}
                    </div>
                </div>
            </div>

            {/* Description */}
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {module.description}
            </p>

            {/* Requirements */}
            {requirements.length > 0 && (
                <div>
                    <div className={GROUP_LABEL}>{t('modules.requirements')}</div>
                    <div className="space-y-1">
                        {requirements.map((req: ModuleRequirement) => (
                            <div key={req.id} className={cx('flex items-start gap-2 text-[var(--ui-text)]', TEXT_SM)}>
                                <span className={`${req.met ? DOT_LIVE : DOT_WARN} mt-1.5`} />
                                <span className="min-w-0">
                                    {req.label}
                                    {!req.met && req.detail && (
                                        <span className="block text-[var(--ui-text-muted)]">{req.detail}</span>
                                    )}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Capabilities */}
            {capabilities.length > 0 && (
                <div>
                    <div className={GROUP_LABEL}>{t('modules.capabilities')}</div>
                    <div className="flex flex-wrap gap-1">
                        {capabilities.map((cap: ModuleCapability) => <Tag key={cap.id} label={cap.label} />)}
                    </div>
                </div>
            )}

            <div className="mt-auto pt-1">
                <ModuleCardFooter module={module} onImport={onImport} onRemoveRequest={onRemoveRequest} busy={busy} />
            </div>
        </div>
    );
}
