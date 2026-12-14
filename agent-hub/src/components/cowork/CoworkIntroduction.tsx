import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { introPlan } from './coworkIntroPlan';
import { coworkIntroStory, type IntroBeat } from './coworkIntroStory';
import type { OrbStep } from '@/api/coworkPlan.types';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useTranslation } from '@/hooks/useTranslation';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import CoworkOrb from './CoworkOrb';
import { useOrbSize } from './coworkOrbPreference';
import CoworkStepRail from './task/CoworkStepRail';
import type { CoworkMode } from './coworkDisplayMode';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, LINK_INLINE } from './coworkUi';

/** How long a scene takes to fade out before the next one arrives (the transition in coworkViewport.css). */
const LEAVE_MS = 260;

/** Long enough to read the line and what is shown under it, never long enough to wait for. */
function readingTime(beat: IntroBeat) {
    const shown = (beat.said ?? beat.sample ?? '').length;
    return Math.min(7000, 900 + beat.line.split(/\s+/).length * 210 + shown * 18);
}

function orbWork(beat: IntroBeat | undefined, flow: OrbStep[]) {
    return {flow: beat?.step ? flow : undefined,
        focus: flow.findIndex(step => step.id === beat?.step), action: beat?.action ?? 'rest' as const};
}

/** What is shown under the line. Two scenes with the same answer keep it in place while the line changes. */
function evidenceOf(beat?: IntroBeat) {
    if (!beat) return 'choice';
    return beat.said || beat.sample ? beat.id : 'none';
}

/** The tour's clock. Bee moves on by herself; Back and Next only choose where to, and the scene on screen leaves first. */
function useTour(story: IntroBeat[]) {
    const reduced = useReducedMotion();
    const [paused, setPaused] = useState(reduced);
    const [scene, setScene] = useState(0);
    const [next, setNext] = useState<number | null>(null);
    const [visible, setVisible] = useState(!document.hidden);
    useEffect(() => {
        const update = () => setVisible(!document.hidden);
        document.addEventListener('visibilitychange', update);
        return () => document.removeEventListener('visibilitychange', update);
    }, []);
    const beat = story[scene];
    const pause = beat ? readingTime(beat) : 0;
    useEffect(() => {
        if (next !== null) {
            const timer = window.setTimeout(() => { setScene(next); setNext(null); }, reduced ? 0 : LEAVE_MS);
            return () => window.clearTimeout(timer);
        }
        if (paused || !visible || !pause) return;
        const timer = window.setTimeout(() => setNext(scene + 1), pause);
        return () => window.clearTimeout(timer);
    }, [scene, next, visible, pause, reduced, paused]);
    const go = (to: number) => setNext(Math.max(0, Math.min(to, story.length)));
    // Skip is an answer, not a scene change: the choice is there at once.
    const skip = () => { setNext(null); setScene(story.length); };
    return {scene, beat, leaving: next !== null, upcoming: next === null ? beat : story[next], go, skip, paused, toggle: () => setPaused(value => !value)};
}

interface IntroductionProps {
    choose: (mode: CoworkMode) => void;
    /** Someone who watches it again: the view they have, marked at the choice, and the way back to it. */
    current?: CoworkMode;
    onClose?: () => void;
}

/** Escape leaves the introduction for someone who can leave it. */
function useEscape(onClose: (() => void) | undefined) {
    const close = useEffectEvent(() => onClose?.());
    const closes = !!onClose;
    useEffect(() => {
        if (!closes) return undefined;
        const listen = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) close(); };
        document.addEventListener('keydown', listen);
        return () => document.removeEventListener('keydown', listen);
    }, [closes]);
}

export default function CoworkIntroduction({ choose, current, onClose }: IntroductionProps) {
    const size = useOrbSize();
    const { t } = useTranslation();
    const story = coworkIntroStory(t);
    const {scene, beat, leaving, upcoming, go, skip, paused, toggle} = useTour(story);
    useEscape(onClose);
    const close = useRef<HTMLButtonElement>(null);
    useEffect(() => { close.current?.focus(); }, []);
    const stage = useRef<HTMLDivElement>(null);
    const asked = useRef(false);
    const finished = !beat;
    // Whoever pressed Next or Skip to get here goes on with the keyboard on the first choice.
    useEffect(() => {
        if (finished && asked.current) stage.current?.querySelector('button')?.focus();
        asked.current = false;
    }, [scene, finished]);
    const {flow, steps} = introPlan(t);
    // The rail keeps its last step while it fades out, so nothing jumps on its way out.
    const railStep = story.slice(0, scene + 1).reduce((last, item) => item.step ?? last, steps[0].id);
    return <div className="cowork-intro" data-orb={size}>
        <small>{t('cowork_home.intro.meet_bee', 'Meet Bee')}</small>
        {onClose && <button ref={close} type="button" className={`${BUTTON_SECONDARY} cowork-intro-close`} onClick={onClose}>{t('cowork_home_flow.view.close_intro', 'Back to Cowork')}</button>}
        <div className="cowork-intro-workspace">
          <div className="cowork-intro-orb"><CoworkOrb work={orbWork(beat, flow)} tone={beat?.tone ?? 'rest'} /></div>
          <div className="cowork-intro-rail" data-shown={!!beat?.step} aria-hidden={!beat?.step}><CoworkStepRail steps={steps} active={railStep} t={t}/></div>
        </div>
        <div ref={stage} className="cowork-intro-stage" aria-live="polite">
          <div key={scene} className="cowork-story-caption" data-leaving={leaving}>
            <h1 className="cowork-intro-line">{(beat?.line ?? t('cowork_home.tour.choose', 'How would you like to work with me?'))
                .split(/(?<=[.!?])\s+/).map((phrase, index) => <span key={index}>{phrase}{' '}</span>)}</h1>
          </div>
          <div key={evidenceOf(beat)} className="cowork-story-evidence" data-leaving={leaving && evidenceOf(upcoming) !== evidenceOf(beat)}>
            <IntroEvidence beat={beat} choose={choose} current={current} />
          </div>
        </div>
        <IntroFooter paused={paused} toggle={toggle} scene={scene} story={story} go={to => { asked.current = true; go(to); }} skip={() => { asked.current = true; skip(); }} />
    </div>;
}

function IntroEvidence({beat, choose, current}: {beat?: IntroBeat} & Pick<IntroductionProps, 'choose' | 'current'>) {
    if (!beat) return <IntroChoices choose={choose} current={current} />;
    if (beat.said) return <p className="cowork-intro-sample cowork-story-said">{beat.said}</p>;
    return beat.sample ? <div className="cowork-intro-sample cowork-story-paper"><MarkdownRenderer content={beat.sample} /></div> : null;
}

/** Where you are in the tour, a step back or ahead, and the way out. After the tour: the way back in. */
function IntroFooter({scene, story, go, skip, paused, toggle}: {paused: boolean; toggle: () => void; scene: number; story: IntroBeat[]; go: (to: number) => void; skip: () => void}) {
    const {t} = useTranslation();
    const back = t('cowork_home.tour.back', 'Back');
    const onward = t('cowork_home.tour.next', 'Next');
    if (scene >= story.length) return <div className="cowork-intro-footer">
        <span>{t('cowork_home.tour.change_later', 'You can change this later.')}</span>
        <button type="button" className={LINK_INLINE} onClick={() => go(0)}>{t('cowork_home.tour.replay', 'Watch the intro again')}</button>
    </div>;
    const action = paused ? t('cowork_guide.play_tour', 'Play intro') : t('cowork_guide.pause_tour', 'Pause intro');
    return <div className="cowork-intro-footer" data-tour>
        <button type="button" className={LINK_INLINE} onClick={toggle} aria-label={action} title={action}>
            {paused ? <Play aria-hidden size={16}/> : <Pause aria-hidden size={16}/>}
        </button>
        <button type="button" className={LINK_INLINE} aria-label={back} title={back} disabled={scene === 0} onClick={() => go(scene - 1)}><ChevronLeft aria-hidden size={16}/></button>
        <ol className="cowork-intro-dots" aria-hidden="true">{story.map((item, index) =>
            <li key={item.id} data-state={index === scene ? 'now' : index < scene ? 'done' : 'ahead'}/>)}</ol>
        <button type="button" className={LINK_INLINE} aria-label={onward} title={onward} onClick={() => go(scene + 1)}><ChevronRight aria-hidden size={16}/></button>
        <button type="button" className={LINK_INLINE} onClick={skip}>{t('cowork_home.intro.skip_tour', 'Skip intro')}</button>
    </div>;
}

/** The two ways to work with Cowork, each with one line that says what you get: talking with Bee, or the overview. */
function IntroChoices({choose, current}: Pick<IntroductionProps, 'choose' | 'current'>) {
    const {t} = useTranslation();
    const id = useId();
    const options: {mode: CoworkMode; name: string; hint: string}[] = [
        {mode: 'orb', name: t('cowork_home.intro.talk', 'Talk to Bee'), hint: t('cowork_home.tour.orb_hint', 'I show what I’m doing while we talk.')},
        {mode: 'advanced', name: t('cowork_overview.advanced', 'Advanced'), hint: t('cowork_home.tour.advanced_hint', 'Your assignments and their settings in one overview.')},
    ];
    return <div className="cowork-intro-choices">{options.map(({mode, name, hint}, index) =>
        <button key={mode} type="button" className={(current ? mode === current : !index) ? BUTTON_PRIMARY : BUTTON_SECONDARY} aria-pressed={current ? mode === current : undefined} onClick={() => choose(mode)}
            aria-labelledby={`${id}-${mode}`} aria-describedby={`${id}-${mode}-hint`}>
            <strong id={`${id}-${mode}`}>{name}</strong><small id={`${id}-${mode}-hint`}>{hint}</small>
        </button>)}</div>;
}
