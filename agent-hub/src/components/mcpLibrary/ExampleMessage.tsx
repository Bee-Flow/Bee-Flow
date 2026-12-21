import { Copy } from 'lucide-react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { copyText } from '@/utils/copyText';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import toast from '../shared/Toast';

interface ExampleProps {
    catalogId?: string | null;
    richVisuals?: boolean;
    actions?: string[];
}

// Plain text for a user to try in chat. No executable links or automatic calls.
// Match the particular action as well as the service. An administrator may have
// enabled only part of the service or the provider may have renamed an action.
function example(t: TranslateFn, id: ExampleProps['catalogId'], names: string[]) {
    switch (id) {
        case 'drawio': return names.includes('create_diagram') && t('mcp_setup.try.drawio', 'Use draw.io to show a flowchart with three steps. Receive a request, review it and send a reply.');
        case 'excalidraw': return names.includes('create_view') && t('mcp_setup.try.excalidraw', 'Sketch the water cycle with arrows in Excalidraw.');
        case 'mermaid': return names.includes('display_mermaid') && t('mcp_setup.try.mermaid', 'Show a Mermaid diagram of the steps for planning a team outing.');
        case 'tomorrow': return names.includes('tio_mcp_apps_show_upcoming') && t('mcp_setup.try.tomorrow', 'Use Tomorrow.io to show the weather forecast for Amsterdam.');
        case 'coingecko_apps': return names.includes('compare-coins') && t('mcp_setup.try.coins', 'Show a CoinGecko chart comparing Bitcoin and Ethereum over the past week.');
        case 'svelte': return names.includes('playground-link') && t('mcp_setup.try.svelte', 'Show a simple button that counts clicks in Svelte Playground.');
        case 'etherscan': return names.includes('render_etherscan_widget') && t('mcp_setup.try.etherscan', 'Show the current Ethereum network fees in an Etherscan chart.');
        default: return null;
    }
}

export function ExampleMessage({ catalogId, richVisuals, actions = [] }: ExampleProps) {
    const { t } = useTranslation();
    if (!actions.length) return null;
    if (richVisuals === false) {
        return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_setup.apps.off', 'Your organisation has turned off interactive views in chat.')}</p>;
    }
    const prompt = example(t, catalogId, actions);
    if (!prompt) return null;
    const copy = async () => {
        try {
            await copyText(prompt);
            toast.success(t('mcp_setup.try.copied', 'Example copied. Paste it into a chat with this service enabled.'));
        } catch {
            toast.error(t('mcp_setup.try.manual', 'Select the example text to copy it manually.'));
        }
    };
    return (
        <div className={cx('flex flex-wrap items-center gap-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-3 text-left', TEXT_SM)}>
            <div className="min-w-[min(100%,12rem)] flex-1">
                <strong className="text-[var(--ui-text)]">{t('mcp_setup.try.title', 'Try this in chat')}</strong>
                <p className="m-0 text-[var(--ui-text-muted)]">{prompt}</p>
            </div>
            <Button icon={Copy} variant="secondary" size="sm" onClick={copy}>{t('mcp_setup.try.copy', 'Copy example')}</Button>
        </div>
    );
}
