import { advanceLayers, updatePattern } from './coworkOrbPattern';
import CoworkOrbSources, { type OrbWork } from './CoworkOrbSources';
import type { NeuralGlyph } from './coworkOrbGlyph';
import { OrbAppearanceContext, type OrbLook } from './coworkOrbAppearance';
import { useOrbTheme } from './useOrbTheme';
import { useOrbSize } from './coworkOrbPreference';
import { createContext, useContext, useMemo, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { drawOrbFrame, type ActivityTone, type OrbPattern } from './coworkOrbFrame';
import { makeOrbGeometry, type OrbGeometry } from './coworkOrbGeometry';

export type { ActivityTone } from './coworkOrbFrame';

const ORB_CLOCK_RATE = .48;
const FRAME_MS = 1000 / 24;
const SETTLE_SECONDS = 3.2;
let geometry: OrbGeometry | undefined;

function fitCanvas(el: HTMLCanvasElement) {
    const pixels = Math.max(1, Math.round(el.clientWidth * Math.min(3, Math.max(2, window.devicePixelRatio || 1))));
    if (pixels !== el.width || pixels !== el.height) el.width = el.height = pixels;
}

interface OrbProps { tone?: ActivityTone; activity?: string; work?: OrbWork }

/** A pinned Bee already represents the activity of the detail panel below it. */
export const HasTaskOrb = createContext(false);

export default function CoworkOrb(props: OrbProps) {
    const anchored = useContext(HasTaskOrb);
    const size = useOrbSize();
    return anchored || size === 'off' ? null : <AnimatedOrb {...props} />;
}

function AnimatedOrb({ tone = 'thinking', activity, work }: OrbProps) {
    const [marks, setMarks] = useState<(NeuralGlyph | null)[]>([]);
    const canvas = useRef<HTMLCanvasElement>(null);
    const reduced = useReducedMotion();
    // Polls can return new objects for the very same step. Keep a settled orb still until the work changes.
    const { id: stepId, kind: stepKind } = work?.flow?.[work?.focus ?? -1] ?? {};
    const target = Math.max(0, Math.min(stepId !== undefined ? (work?.focus ?? 0) : marks.length - 1, marks.length - 1));
    const ordered = !!work?.flow?.length;
    const progress = useRef({ id: '' });
    const options = useContext(OrbAppearanceContext);
    const palette = useOrbTheme();
    const look = useMemo(() => options.themeColors ? { ...options, ...palette } : { ...options, lightSurface: palette.lightSurface }, [options, palette]);
    const still = reduced || tone === 'rest' || !look.tempo;
    const scene = useRef<Scene>({ target, look, still, layers: [] });
    const refresh = useRef<() => void>(() => {});
    useLayoutEffect(() => {
        if (!canvas.current || typeof CanvasRenderingContext2D === 'undefined') return;
        const ctx = canvas.current.getContext('2d');
        if (ctx) return attachCanvas(ctx, scene.current, refresh);
    }, []);
    useLayoutEffect(() => {
        Object.assign(scene.current, { target, look, still });
        const step = stepId !== undefined && stepKind !== undefined ? { id: stepId, kind: stepKind } : undefined;
        updatePattern(scene.current.layers, marks, { ordered, target, step, reduced: still }, progress.current);
        refresh.current();
    }, [marks, ordered, still, target, tone, activity, stepId, stepKind, look]);

    return <div aria-hidden="true" className="cowork-orb" data-tone={tone}>
        <CoworkOrbSources action={tone} {...work} onRead={setMarks} />
        <canvas ref={canvas} width="256" height="256" />
    </div>;
}

interface Scene { target: number; look: OrbLook; still: boolean; layers: OrbPattern[] }

function settle({ target, layers }: Scene) {
    const current = layers.at(-1);
    if (!current) return;
    layers.splice(0, layers.length - 1);
    Object.assign(current, { opacity: 1, focus: target, phase: 1 });
}

// One short transition per update. Rest, hidden tabs and reduced motion never
// run a frame loop. A long-running assignment can stay open without moving.
function attachCanvas(ctx: CanvasRenderingContext2D, scene: Scene, refresh: { current: () => void }) {
    const el = ctx.canvas;
    const model = geometry ??= makeOrbGeometry();
    const clock = { time: 0, beat: 0 };
    const draw = () => drawOrbFrame(ctx, model, clock, scene.layers, scene.look);
    let visible = true;
    let frame = 0;
    let elapsed = 0;
    let last: number | undefined;
    const tick = (now: number) => {
        frame = 0;
        const delta = last === undefined ? 0 : now - last;
        if (last === undefined || delta >= FRAME_MS) {
            last = now;
            const seconds = Math.min(delta / 1000, .08);
            elapsed += delta / 1000;
            clock.time += seconds * ORB_CLOCK_RATE * scene.look.tempo;
            clock.beat = .4 * Math.sin(Math.PI * Math.min(elapsed / SETTLE_SECONDS, 1));
            advanceLayers(scene.layers, scene.target, seconds);
            if (elapsed >= SETTLE_SECONDS) settle(scene);
            draw();
        }
        if (elapsed < SETTLE_SECONDS) frame = requestAnimationFrame(tick);
    };
    const sync = () => {
        if (scene.still || !visible || document.hidden) {
            if (frame) cancelAnimationFrame(frame);
            frame = 0;
            last = undefined;
            settle(scene);
            clock.beat = 0;
            elapsed = SETTLE_SECONDS;
        } else if (!frame && elapsed < SETTLE_SECONDS) {
            last = undefined;
            frame = requestAnimationFrame(tick);
        }
        if (visible && !document.hidden) draw();
    };
    refresh.current = () => {
        elapsed = 0;
        sync();
    };
    const resize = () => {
        fitCanvas(el);
        if (visible && !document.hidden) draw();
    };
    const viewport = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        sync();
    });
    viewport?.observe(el);
    const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    size?.observe(el);
    fitCanvas(el);
    document.addEventListener('visibilitychange', sync);
    return () => {
        if (frame) cancelAnimationFrame(frame);
        refresh.current = () => {};
        viewport?.disconnect();
        size?.disconnect();
        document.removeEventListener('visibilitychange', sync);
    };
}
