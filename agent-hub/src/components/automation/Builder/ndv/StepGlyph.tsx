import {
    AppWindow, Bell, BookOpen, Box, Braces, ChevronsDown, Clock, Code2, Copy, FileDown, FileSignature, FileSpreadsheet, FileText, Globe,
    Hourglass, Layers, LogOut, OctagonX, Pencil, Presentation, RectangleHorizontal, Repeat, Rows3, ScanText,
    ShieldCheck, Sigma, Sparkles, Split, Table2, TableProperties, VenetianMask, Webhook, Workflow, Wrench, ClipboardList,
    type LucideIcon,
} from 'lucide-react';
import IntegrationLogoJs from '../flow/nodes/IntegrationLogo';
import { TRIGGER_ICONS, triggerIconKey } from '../flow/triggerIcons';
import type { FlowStep } from '../flow/types';

const IntegrationLogo = IntegrationLogoJs;

/**
 * The glyph the canvas card of this step carries, for the drawer header's
 * 32px tile. Mirrors the per-node `icon={…}` choices in flow/nodes/*; an app
 * action shows its IntegrationLogo only when the app HAS one, and the wrench
 * the card falls back to otherwise.
 */
const TYPE_ICON: Record<string, LucideIcon> = {
    ai_step: Sparkles, approval: ShieldCheck, fill_document: FileSignature,
    dedupe: Copy, flatten: Rows3, knowledge_write: BookOpen, layer_output: LogOut, call_step: Box,
    aggregate: Layers, summarize: Sigma, return_to_app: AppWindow, datetime: Clock, stop_error: OctagonX,
    set: Pencil, datatable: Table2, read_table: FileSpreadsheet, table: TableProperties, write_table: FileDown, switch: Split, parse_json: Braces, presentation: Presentation,
    call_layer: Layers, slide: RectangleHorizontal, tokenize: VenetianMask, untokenize: VenetianMask,
    guard: ShieldCheck, wait: Hourglass, generate_document: FileText, code: Code2,
    data_extraction: ScanText, filter: Split, condition: Split, http_request: Globe, webhook_response: Webhook,
    notification: Bell, limit: ChevronsDown, loop: Repeat, form_page: ClipboardList,
};

export default function StepGlyph({ step, size = 16 }: { step: FlowStep; size?: number }) {
    const Icon = step.type === 'trigger'
        ? TRIGGER_ICONS[triggerIconKey(step)]
        : TYPE_ICON[String(step.type || '')] || Workflow;
    if (step.type === 'integration_action' && step.tool) {
        return <IntegrationLogo tool={step.tool} size={size} fallback={<Wrench size={size} />} />;
    }
    return <Icon size={size} />;
}
