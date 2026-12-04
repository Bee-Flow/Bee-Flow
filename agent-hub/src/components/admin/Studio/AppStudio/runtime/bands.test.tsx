import { describe, expect, it } from 'vitest';
import AppSection from './AppSection';
import AppPageHeader from './components/AppPageHeader';
import { resolveNodeStyle, resolveSectionStyle } from './styleResolver';
import { AssetTransportProvider } from './assets/assetTransport';
import { renderInRuntime } from '@/test/appRuntimeRender';
import { withoutPartClasses } from '@/test/appPartClasses';
import type { StyleKnobs } from './styleResolver.types';
import type { AppSection as AppSectionModel } from '../inspector/appDefinition';

/**
 * The bold bands (background 'primary' / 'contrast', css/bands.css), the box and backdrop knobs a
 * section newly carries, and the page_header look 'spotlight'. Every value a stored definition can
 * hold today resolves exactly as before; the look snapshots pin that over the whole corpus.
 */

const section = (style: Record<string, unknown>) => resolveSectionStyle({ style: style as StyleKnobs });
const node = (style: Record<string, unknown>) => resolveNodeStyle({ style: style as StyleKnobs });

describe('background primary / contrast', () => {
    it('the base values resolve as before and name no band', () => {
        expect(section({ padding: 4, gap: 3, background: 'gradient' }).className).toBe('app-grid');
        expect(section({ padding: 4, gap: 3, background: 'panel' }).className).toBe('app-grid app-surface');
        expect(node({ span: 6, background: 'tint' }).className).toBe('app-node min-w-0 app-span-6');
        expect(node({ span: 6, background: 'neon' }).style.background).toBeUndefined();
    });

    it('a section band is a class plus the captured fill, with the theme corners', () => {
        for (const value of ['primary', 'contrast']) {
            const { className, style } = section({ padding: 6, gap: 3, background: value });
            expect(className).toBe(`app-grid app-band app-band--${value}`);
            expect(style.background).toBe('var(--app-band-fill)');
            expect(style.borderRadius).toBe('var(--app-radius)');
            expect(style.boxShadow).toBeUndefined();
        }
    });

    it('a node box takes the band the same way, and its own radius knob still wins', () => {
        const { className, style } = node({ span: 6, background: 'contrast', radius: 'lg' });
        expect(className).toBe('app-node min-w-0 app-span-6 app-band app-band--contrast');
        expect(style.background).toBe('var(--app-band-fill)');
        expect(style.borderRadius).toBe('12px');
    });

    it('a backgroundColor paints over the band, so the content keeps the theme colours', () => {
        const s = section({ padding: 6, gap: 3, background: 'primary', backgroundColor: '#fef3c7' });
        expect(s.className).toBe('app-grid');
        expect(s.style.background).toBe('#fef3c7');
        const n = node({ span: 6, background: 'primary', backgroundColor: 'success' });
        expect(n.className).toBe('app-node min-w-0 app-span-6');
    });
});

describe('box and backdrop knobs on a section', () => {
    it('margins, shadow, border and fill translate as on a node cell; opacity is not read', () => {
        const { className, style } = section({
            padding: 4, gap: 3, background: 'none',
            marginTop: 2, marginBottom: 4, shadow: 'md', borderSides: 'top', borderWidth: 3, borderColor: 'primary', backgroundColor: 'primary', opacity: 40,
        });
        expect(className).toBe('app-grid');
        expect(style).toMatchObject({
            marginTop: 'calc(8px * var(--app-space, 1))',
            marginBottom: 'calc(16px * var(--app-space, 1))',
            boxShadow: 'var(--app-shadow-2)',
            borderStyle: 'solid',
            borderWidth: '3px 0px 0px 0px',
            borderColor: 'var(--app-primary)',
            background: 'color-mix(in srgb, var(--app-primary) 14%, var(--bg-card))',
        });
        expect(style.opacity).toBeUndefined();
    });

    it('a picture marks the section and AppSection draws the layer inside it', () => {
        expect(section({ padding: 4, gap: 3, background: 'none', backgroundImage: 'asset:abc' }).className).toBe('app-grid app-has-backdrop');
        const model = { id: 'sec_pic', style: { padding: 4, gap: 3, background: 'none', backgroundImage: 'asset:abc', backgroundFit: 'tile', backgroundOverlay: 'dim' }, children: [] } as unknown as AppSectionModel;
        const { container } = renderInRuntime(
            <AssetTransportProvider publicToken="f00d"><AppSection section={model}><p>Body</p></AppSection></AssetTransportProvider>,
        );
        const el = container.querySelector('[data-section-id="sec_pic"]') as HTMLElement;
        const layer = el.querySelector('[data-app-backdrop]') as HTMLElement;
        expect(layer.dataset.fit).toBe('tile');
        expect(layer.dataset.overlay).toBe('dim');
        expect(layer.style.getPropertyValue('--app-backdrop-image')).toContain('/api/public-app/f00d/assets/abc');
    });

    it('a section without a picture draws no layer', () => {
        const model = { id: 'sec_none', style: { padding: 4, gap: 3, background: 'none' }, children: [] } as unknown as AppSectionModel;
        const { container } = renderInRuntime(<AppSection section={model}><p>Body</p></AppSection>);
        expect(container.querySelector('[data-app-backdrop]')).toBeNull();
        expect(container.querySelector('[data-section-id="sec_none"]')!.className).toBe('app-grid');
    });
});

describe("page_header look 'spotlight'", () => {
    it('is a primary band with a display title, a lede and the actions below, and no divider', () => {
        const header = { id: 'cmp_ph', type: 'page_header', visible: true, props: { title: 'Review', subtitle: 'Before Monday', icon: 'Rocket', showDivider: true, look: 'spotlight' }, style: { span: 12, gap: 3 } };
        const { container } = renderInRuntime(<AppPageHeader node={header}><button type="button">Open</button></AppPageHeader>);
        const root = container.querySelector('[data-app-pageheader]') as HTMLElement;
        expect(withoutPartClasses(root.className)).toBe('w-full min-w-0 app-band app-band--primary app-pageheader--spotlight');
        expect(root.dataset.appPageheaderLook).toBe('spotlight');
        expect(root.getAttribute('style')).toBeNull();
        expect(withoutPartClasses(root.querySelector('h1')!.className)).toBe('app-pageheader__display break-words');
        expect(root.querySelector('p')!.textContent).toBe('Before Monday');
        expect(root.querySelector('[data-app-pageheader-actions]')!.textContent).toBe('Open');
        expect(root.querySelector('hr')).toBeNull();
    });
});
