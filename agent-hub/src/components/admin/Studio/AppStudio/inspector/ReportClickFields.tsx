import useTranslation from '@/hooks/useTranslation';
import type { AppDefinition, AppNode } from './appDefinition';
import { TileInteractionFields } from './panels/InteractionFields';
import { usePatch } from './panels/kit';

type Obj = Record<string, unknown>;
const readsMeasures = (v: unknown): boolean => !!v && typeof v === 'object' && (v as Obj).kind === 'measures';

/** A chart or a tile over measures: the visuals whose click the report runtime answers (useChartReport, useDrillOpen). */
function isReportVisual(node: AppNode): boolean {
    const props = (node.props ?? {}) as Obj;
    if (node.type === 'chart') return readsMeasures(props.source);
    if (node.type === 'stat') return readsMeasures(props.value);
    return false;
}

interface ReportClickFieldsProps {
    node: AppNode;
    definition: AppDefinition;
    onCommit: (definition: AppDefinition) => void;
    disabled: boolean;
}

/**
 * The Behaviour tab of a chart or a tile over measures: what a click does, set by hand. A click on a bar
 * opens the bar's menu (filter the other visuals, the rows behind the number); the screen picked here is
 * the screen a click opens with this screen's filters (spec: `drillTarget`). Next to "Set up with AI",
 * not instead of it.
 */
export default function ReportClickFields({ node, definition, onCommit, disabled }: ReportClickFieldsProps) {
    const { t } = useTranslation();
    const patch = usePatch(node, definition, onCommit);
    if (!isReportVisual(node)) return null;
    const chart = node.type === 'chart';
    return (
        <section className="mb-4 flex flex-col gap-2 border-b border-[var(--border-default)] pb-4" data-testid="report-click-fields">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                {chart ? t('studio_reports.behaviour.click_bar', 'When a bar is clicked') : t('studio_reports.behaviour.click_tile', 'When the tile is clicked')}
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
                {chart
                    ? t('studio_reports.behaviour.bar_menu', 'A click on a bar opens a menu: filter the other visuals of this screen by that bar, or show the rows behind its number. Pick a screen below to also offer opening it.')
                    : t('studio_reports.behaviour.tile_open', 'Pick a screen and a click on the tile opens it, with the filters of this screen.')}
            </p>
            <TileInteractionFields node={node} definition={definition} patch={patch} disabled={disabled} />
        </section>
    );
}
