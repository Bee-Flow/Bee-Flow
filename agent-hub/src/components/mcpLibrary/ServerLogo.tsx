import McpLogo, { bestLogoUrl, type McpLogoServer } from '../../utils/mcpLogos';
import { cx } from '@/ui/cx';

interface ServerLogoProps {
    server: McpLogoServer & { name: string };
    size?: number;
}

/** Give dark marks a light surface in both themes. The adjacent name labels the service. */
export default function ServerLogo({ server, size = 32 }: ServerLogoProps) {
    return (
        <span
            className={cx('grid shrink-0 place-items-center overflow-hidden border border-[var(--border-subtle)]',
                size >= 36 ? 'h-10 w-10 rounded-[10px]' : 'h-8 w-8 rounded-lg',
                bestLogoUrl(server) ? 'bg-white [&>span]:text-slate-800' : 'bg-[var(--bg-tertiary)]')}
            aria-hidden="true"
        >
            <McpLogo server={server} size={Math.round(size * 0.68)} />
        </span>
    );
}
