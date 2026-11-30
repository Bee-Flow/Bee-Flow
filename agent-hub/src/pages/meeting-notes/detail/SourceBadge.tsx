import { cx, TEXT_XS } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import { sourceBadge } from '../lib/sourceBadge';

/** Teams, Meet, Talk, Nextcloud, Recording or Upload: where the meeting came from, icon and name in its tint. */
export default function SourceBadge({ source, className }: { source: string | undefined | null; className?: string }) {
    const { t } = useTranslation();
    const meta = sourceBadge(source, t);
    if (!meta) return null;
    const { Icon, label, tone, title, kind } = meta;
    return (
        <span
            data-testid="meeting-source"
            data-source={kind}
            title={title}
            className={cx(
                'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-medium',
                tone, TEXT_XS, className,
            )}
        >
            <Icon className="size-3" aria-hidden="true" />
            {label}
        </span>
    );
}
