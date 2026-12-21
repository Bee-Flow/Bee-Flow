import type { TranslateFn } from '@/hooks/useTranslation';
import type { PreparedBrief } from '../creation/designBrief';

/** Before a reload the pane knows the exact wrapper. After a reload, recognize both
 * ends of Studio's generated English or localized brief, including pre-visual editor
 * versions. An ordinary multi-paragraph message remains the author's own text. */
function knownWrapper(intro: string, instructions: string, t: TranslateFn) {
    const app = t('studio_workspace.brief_app', 'Build this app in Bee Flow Studio.');
    const table = t('studio_workspace.brief_screen', 'Build one screen using table {id}. Preserve existing screens and permissions.', { id: '{id}' });
    const [before, after] = table.split('{id}');
    const matches = intro === app || (!!before && !!after && intro.startsWith(before) && intro.endsWith(after));
    if (!matches) return false;
    const old = t('studio_workspace.brief_finish', 'Use Bee Flow bindings and role checks. Test the interactions, empty states and narrow layout.');
    const current = t('studio_visual.brief_finish', 'Connect the data and actions. Respect access permissions. Check the controls, the mobile layout and what people see when there is no data.');
    const result = t('studio_visual.brief_result', 'Keep temporary choices on the screen. Connect data and actions where needed. Respect access permissions. Check the controls, phone layout and empty states.');
    return [old, current, result].some(ending => !!ending && instructions.endsWith(ending));
}

const english: TranslateFn = (_key, fallback) => typeof fallback === 'string' ? fallback : '';

export function preparedRequest(content: string, brief: PreparedBrief | undefined, t: TranslateFn) {
    if (brief) {
        const intro = (brief.sentIntro || brief.intro) + '\n\n';
        const end = '\n\n' + brief.instructions.join(' ');
        if (content.startsWith(intro) && content.endsWith(end)) return content.slice(intro.length, -end.length);
    }
    const parts = content.split('\n\n');
    if (parts.length < 3) return null;
    const intro = parts[0];
    const instructions = parts[parts.length - 1];
    if (!knownWrapper(intro, instructions, t) && !knownWrapper(intro, instructions, english)) return null;
    return parts.slice(1, -1).join('\n\n');
}
