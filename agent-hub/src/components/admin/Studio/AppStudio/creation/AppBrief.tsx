import { useState } from 'react';
import { ArrowRight, Blocks, Check, PanelsTopLeft, Sparkles, WandSparkles } from 'lucide-react';
import SegmentedControl from '@/components/shared/SegmentedControl';
import { Button } from '@/ui/Button';
import useTranslation from '@/hooks/useTranslation';
import { presetDescription } from '../inspector/designPresetText';
import { APP_DESIGN_PRESETS } from '../runtime/appDesignPresets';
import { briefText, directions, prepareBrief, starterIdeas, type BuildMethod, type Direction, type PreparedBrief, type ScreenSource } from './designBrief';
import DesignPreview from './DesignPreview';
import './appBrief.css';

interface Props {
    source?: ScreenSource;
    canCode?: boolean;
    busy?: boolean;
    onContinue: (prompt: string, look: Direction, brief: PreparedBrief) => void;
}

function DesignChoices({ selected, onSelect, screen, busy }: { selected: Direction; onSelect: (key: Direction) => void; screen: boolean; busy: boolean }) {
    const { t } = useTranslation();
    const [expanded, show] = useState(false);
    const featured = directions(t, screen);
    // The creation API's enum is generated from this same catalogue.
    const extra = APP_DESIGN_PRESETS.filter((p) => !featured.some((f) => f.id === p.id))
        .map((p) => ({ id: p.id as Direction, title: p.name }));
    const current = extra.find((p) => p.id === selected);
    const compact = current ? [...featured.slice(0, 3), current] : featured;
    const choices = expanded ? [...featured, ...extra] : compact;
    return (
        <fieldset className="studio-brief-styles" disabled={busy}>
            <legend className="w-full">
                <span className="flex items-center justify-between gap-2">
                    {t('studio_workspace.style', 'Visual direction')}
                    {!screen && <button type="button" aria-expanded={expanded} onClick={() => show(!expanded)}>
                        {expanded ? t('studio_workspace.less_styles', 'Show fewer styles')
                            : t('studio_workspace.all_styles', 'All styles ({n})', { n: APP_DESIGN_PRESETS.length })}
                    </button>}
                </span>
            </legend>
            <div>
                {choices.map(({ id, title }) => {
                    const preset = APP_DESIGN_PRESETS.find((p) => p.id === id);
                    return (
                        <button type="button" key={id} onClick={() => onSelect(id)} aria-pressed={selected === id} data-preset={id}
                            title={preset && presetDescription(preset, t)}>
                            <DesignPreview preset={preset} />
                            <span>{title}{selected === id && <Check size={15} aria-hidden />}</span>
                        </button>
                    );
                })}
            </div>
        </fieldset>
    );
}

function MethodPicker({ canCode, value, onChange, busy }: { canCode: boolean; value: BuildMethod; onChange: (choice: BuildMethod) => void; busy: boolean }) {
    const { t } = useTranslation();
    const title = t('studio_visual.preferences', 'Component preferences');
    const hints = {
        auto: canCode ? t('studio_visual.auto_hint', 'The assistant can combine standard and custom components. Edit both on the same canvas.') : t('studio_workspace.method_auto_help', 'The assistant chooses how to build each part of the screen.'),
        visual: t('studio_visual.standard_hint', 'Use only controls from the Studio library.'),
        code: t('studio_visual.custom_hint', 'Create reusable controls for this app. Select a part in the editor to change it.'),
    };
    const labels = {
        auto: t('studio_visual.auto', 'Automatic'),
        visual: t('studio_visual.standard', 'Standard only'),
        code: t('studio_visual.custom_controls', 'Custom controls'),
    };
    return (
        <details className="studio-brief-method">
            <summary>
                <span>{title}</span>
                {value !== 'auto' && <strong>{labels[value]}</strong>}
            </summary>
            <div>
                <SegmentedControl<BuildMethod> value={value} onChange={onChange} ariaLabel={title} disabled={busy} size="sm" options={[
                    { value: 'auto', label: labels.auto, icon: <WandSparkles size={14} aria-hidden /> },
                    { value: 'visual', label: labels.visual, icon: <PanelsTopLeft size={14} aria-hidden /> },
                    ...(canCode ? [{ value: 'code' as const, label: labels.code, icon: <Blocks size={14} aria-hidden /> }] : []),
                ]} />
                <p role="status">{hints[value]}</p>
            </div>
        </details>
    );
}

/** New app and existing table share this step. The message stays in the composer until the author sends it. */
export default function AppBrief({ source, busy = false, canCode = !source, onContinue }: Props) {
    const { t } = useTranslation();
    const [look, setLook] = useState<Direction>('free');
    const [preferredMethod, choose] = useState<BuildMethod>('auto');
    const method = preferredMethod === 'code' && !canCode ? 'auto' : preferredMethod;
    const ideas = starterIdeas(t, source);
    const [request, setRequest] = useState(source ? ideas[0][1] : '');
    const isCustom = !!request.trim() && !ideas.some(([, idea]) => request === idea);
    const example = (text: string) => isCustom ? request.trimEnd() + '\n' + text : text;
    const brief = prepareBrief(t, request, look, source, { method, canCode });
    const ready = !!request.trim() && !busy;
    return (
        <div className="studio-app-brief">
            <label>
                {source ? t('studio_workspace.ask_screen', 'What should people see or do on this screen?') : t('studio_workspace.ask_app', 'Who will use this app and what do they need to do?')}
                <textarea value={request} onChange={(e) => setRequest(e.target.value)} rows={4} maxLength={4000} disabled={busy}
                    placeholder={t('studio_workspace.ask_hint', 'Describe the workflow, data and design you have in mind.')} />
            </label>
            <div className="studio-brief-ideas">
                <span>{t('studio_workspace.idea_label', 'Try an example')}</span>
                {ideas.map(([title, text]) => <button key={title} type="button" aria-pressed={request === text}
                    disabled={busy || example(text).length > 4000 || (isCustom && request.includes(text))} onClick={() => setRequest(example(text))}>{title}</button>)}
            </div>
            <DesignChoices selected={look} onSelect={setLook} screen={!!source} busy={busy} />
            <MethodPicker canCode={canCode} value={method} onChange={choose} busy={busy} />
            <div className="studio-brief-footer">
                <p><Sparkles size={16} aria-hidden />
                    {source
                        ? t('studio_workspace.screen_send', 'Review the draft in the assistant. The builder starts when you send it.')
                        : t('studio_workspace.new_send', 'Creates a draft app. Review the message in the assistant before you send it.')}
                </p>
                <Button variant="primary" icon={ArrowRight} disabled={!ready} busy={busy} onClick={() => { if (ready) onContinue(briefText(brief), look, brief); }}>
                    {t('studio_workspace.to_builder', 'Continue to builder')}
                </Button>
            </div>
        </div>
    );
}
