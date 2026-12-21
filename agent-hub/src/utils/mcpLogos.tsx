import { useState } from 'react';
import { MCP_ICON_FILES } from './mcpIconFiles';
import { cx } from '@/ui/cx';

export interface McpLogoServer {
    id?: string | null;
    name?: string;
    icon?: string | null;
    repository?: string | null;
    homepage?: string | null;
}

const localUrl = (file: string) => `/mcp-icons/${file}`;
const knownIcons = new Set(Array.from(MCP_ICON_FILES.values(), localUrl));

/** Never make the viewer's browser fetch a registry- or server-supplied URL. */
export function bestLogoUrl(server: McpLogoServer) {
    const file = server.id && MCP_ICON_FILES.get(server.id);
    if (file) return localUrl(file);
    return server.icon && knownIcons.has(server.icon) ? server.icon : null;
}

interface McpLogoProps {
    server: McpLogoServer;
    size?: number;
    className?: string;
}

export default function McpLogo({ server, size = 32, className }: McpLogoProps) {
    const src = bestLogoUrl(server);
    const [failed, setFailed] = useState<string>();
    if (src && src !== failed) {
        return (
            <img
                src={src}
                width={size}
                height={size}
                loading="lazy"
                referrerPolicy="no-referrer"
                alt=""
                className={cx('block shrink-0 rounded object-contain', className)}
                onError={() => setFailed(src)}
            />
        );
    }

    const emoji = server.icon && /^\p{Extended_Pictographic}[\uFE0F]?$/u.test(server.icon) ? server.icon : null;
    const letter = Array.from(server.name?.trim() || '?')[0].toLocaleUpperCase();
    return <span className={cx('font-bold text-[var(--ui-text)]', className)}>{emoji || letter}</span>;
}
