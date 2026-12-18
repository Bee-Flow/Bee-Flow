import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { withoutPartClasses } from '@/test/appPartClasses';
import AppRenderer from './AppRenderer';
import EditorNodeWrapper from '../editor/EditorNodeWrapper';
import { AppEditorProvider } from '../state/AppEditorContext';

/**
 * The height chain, tested as a CHAIN.
 *
 * `height:'fill'` was broken for as long as it has existed: `.app-runtime` got
 * `h-full min-h-0` but stayed `display:block` (there is no CSS rule for that
 * class anywhere), so the max-width wrapper's `flex-1` was inert, it collapsed
 * to content height, and the section inside it rendered at its natural size —
 * a short band at the top of a large monitor with dead space below.
 *
 * Unit tests over resolveNodeStyle/resolveSectionStyle could not have caught
 * that: every individual declaration was correct. The bug lived in the
 * composition. So this file walks the real rendered ancestry and asserts the
 * INVARIANT rather than class strings — an ancestor either has a definite
 * height of its own, or is a flex container whose child is told to grow.
 */

const FILL_SECTION = {
    id: 'sec_fill',
    style: { padding: 0, gap: 0, background: 'none', height: 'fill' },
    children: [],
};

// A fill pane holding a fill list: the shape of every inbox sidebar, and the
// one that exposes the editor/run divergence — EditorNodeWrapper's extra div
// sits between the grid cell and the component, below the section.
const FILL_SPLIT = {
    id: 'sec_split',
    style: { padding: 0, gap: 0, background: 'none', height: 'fill' },
    children: [{
        id: 'cmp_pane',
        type: 'pane',
        props: { direction: 'vertical', scroll: 'auto' },
        style: { span: 12, gap: 0, padding: 0, height: 'fill' },
        children: [{
            id: 'cmp_list',
            type: 'list',
            props: { source: { kind: 'static', value: [{ id: 'a', title: 'One' }] }, titleKey: 'title' },
            style: { span: 12, height: 'fill' },
        }],
    }],
};

// The chain that used to die at the tab strip: pane → tabs → tab → card → list.
// Every tabbed work surface in a real app looks like this, and before `tabs`
// and `tab` owned a `height` knob the panel was content-height no matter how
// much room the pane handed it — so the content had to name a pixel number and
// left dead space under it on a large monitor.
const FILL_TABS = {
    id: 'sec_tabs',
    style: { padding: 0, gap: 0, background: 'none', height: 'fill' },
    children: [{
        id: 'cmp_pane',
        type: 'pane',
        props: { direction: 'vertical', scroll: 'auto' },
        style: { span: 12, gap: 0, padding: 0, height: 'fill' },
        children: [{
            id: 'cmp_tabs',
            type: 'tabs',
            props: { look: 'underline' },
            style: { span: 12, gap: 0, padding: 0, height: 'fill' },
            children: [{
                id: 'cmp_tab',
                type: 'tab',
                props: { label: 'Log' },
                style: { gap: 0, padding: 0, height: 'fill' },
                children: [{
                    id: 'cmp_card',
                    type: 'card',
                    props: { title: 'Activity' },
                    style: { span: 12, gap: 0, padding: 0, height: 'fill' },
                    children: [{
                        id: 'cmp_list',
                        type: 'list',
                        props: { source: { kind: 'static', value: [{ id: 'a', title: 'One' }] }, titleKey: 'title' },
                        style: { span: 12, height: 'fill' },
                    }],
                }],
            }],
        }],
    }],
};

const PLAIN_SECTION = {
    id: 'sec_plain',
    style: { padding: 4, gap: 3, background: 'none' },
    children: [],
};

function definitionWith(section, screen = {}) {
    return {
        schemaVersion: 2,
        meta: { name: 'T' },
        theme: {},
        homeScreenId: 'scr_1',
        screens: [{
            id: 'scr_1', name: 'One', showInNav: true, maxWidth: 'full', sections: [section], ...screen,
        }],
        actions: {},
    };
}

/**
 * Can this element resolve to a definite height? Three legitimate ways, and the
 * chain only works if EVERY link uses one of them:
 *   - h-full          → 100% of its parent (which the walk checks in turn)
 *   - flex-1 / grow=1 → a flex item taking the leftover space
 *   - a stretched row → a grid item in a grid whose single row is minmax(0,1fr)
 *
 * flexGrow is read as a LONGHAND: jsdom drops the `flex` shorthand entirely, so
 * asserting on `style.flex` here would silently pass on anything.
 */
// The editor's wrapper between a cell and its component is `display: contents` (editor.css):
// it draws no box, so height passes straight through it to the component, as in run mode.
const BOXLESS = 'ase-node-body';

function heightDefinite(el) {
    const cls = el.className || '';
    if (cls.split(/\s+/).includes(BOXLESS)) return true;
    if (/\bh-full\b/.test(cls)) return true;
    if (/\bflex-1\b/.test(cls) || el.style?.flexGrow === '1') return true;
    let parent = el.parentElement;
    if (parent?.classList.contains(BOXLESS)) parent = parent.parentElement;
    const parentCls = parent?.className || '';
    return /\bapp-section-fill\b/.test(parentCls) || /\bapp-fill\b/.test(parentCls);
}

/**
 * Walk from `el` up to (and including) `stopAt`. Returns the first link that
 * cannot carry height, so a failure names the offending element rather than
 * just saying false.
 */
function firstBrokenLink(el, stopAt) {
    let node = el;
    while (node) {
        if (!heightDefinite(node)) return `${node.tagName.toLowerCase()}.${node.className}`;
        if (node === stopAt) return null;
        node = node.parentElement;
    }
    return 'reached the document without hitting the stop element';
}

describe('row allocation in a fill grid', () => {
    const body = { id: 'cmp_body', type: 'pane', style: { height: 'fill' }, children: [] };
    const note = { id: 'cmp_note', type: 'heading', props: { text: 'Notice' } };
    const footer = { ...note, id: 'cmp_footer', props: { text: 'Footer' } };
    const grid = (type, children, extra) => definitionWith({
        ...FILL_SECTION,
        children: [{ id: 'cmp_grid', type, style: { height: 'fill' }, children, ...extra }],
    });
    const rows = (container) => container.querySelector('[data-node-id="cmp_grid"] .app-grid').style.gridTemplateRows;

    it.each(['tab', 'card', 'container'])('moves the grow track with a conditional sibling in a %s', (type) => {
        const banner = { ...note, visible: false, visibleWhen: { kind: 'formula', expr: 'currentUser != null' } };
        const definition = grid(type, [banner, body, footer]);
        const { container, rerender } = render(<AppRenderer definition={definition} />);
        expect(rows(container)).toBe('minmax(0, 1fr) auto');
        rerender(<AppRenderer definition={definition} currentUser={{ id: 'user' }} />);
        expect(rows(container)).toBe('auto minmax(0, 1fr) auto');
        rerender(<AppRenderer definition={definition} />);
        expect(rows(container)).toBe('minmax(0, 1fr) auto');
    });

    it('counts hidden and modal cells only on the canvas, and never counts a role-gated cell', () => {
        const definition = grid('container', [
            { ...note, visible: false },
            { id: 'cmp_dialog', type: 'modal', children: [] },
            { ...note, id: 'cmp_gate', visibleToRoles: ['admin'] },
            body,
        ]);
        const { container, rerender } = render(<AppRenderer definition={definition} previewRole="reader" />);
        expect(rows(container)).toBe('minmax(0, 1fr)');
        rerender(<AppRenderer definition={definition} mode="edit" previewRole="reader" />);
        expect(rows(container)).toBe('auto auto minmax(0, 1fr)');
        expect(container.querySelector('[data-node-id="cmp_note"]').style.opacity).toBe('0.4');
        expect(container.querySelector('[data-node-id="cmp_gate"]')).toBeNull();
    });

    it('packs the visible cells after resolving each repeated item in its own scope', () => {
        const definition = grid('container', [
            { ...note, visibleWhen: { kind: 'formula', expr: 'item.show' }, style: { span: 6 } },
            { ...body, style: { height: 'fill', span: 6 } },
        ], { repeat: { kind: 'static', value: [{ show: false }, { show: true }] } });
        const { container } = render(<AppRenderer definition={definition} />);
        expect(container.querySelectorAll('[data-node-id="cmp_note"]')).toHaveLength(1);
        expect(rows(container)).toBe('minmax(0, 1fr) auto');
    });
});

describe('full-height screens', () => {
    it('carries height from .app-runtime down to a fill section', () => {
        // This is the test that fails on the pre-fix code.
        const { container } = render(
            <AppRenderer definition={definitionWith(FILL_SECTION)} screenId="scr_1" mode="run" />,
        );
        const runtime = container.querySelector('.app-runtime');
        const section = container.querySelector('[data-section-id="sec_fill"]');
        expect(runtime).toBeTruthy();
        expect(section).toBeTruthy();
        expect(firstBrokenLink(section, runtime)).toBe(null);
    });

    it('leaves a screen without a fill section exactly as it was', () => {
        // The whole safety story for already-installed apps is this one gate:
        // NO layout classes appear on a plain screen. `app-screen-enter` is the
        // one deliberate addition (App Design v2) — an opacity/translate fade
        // that costs no layout and lasts 0ms under reduced motion.
        const { container } = render(
            <AppRenderer definition={definitionWith(PLAIN_SECTION)} screenId="scr_1" mode="run" />,
        );
        const runtime = container.querySelector('.app-runtime');
        expect(withoutPartClasses(runtime.className)).toBe('app-runtime app-screen-enter w-full');
        expect(withoutPartClasses(runtime.firstElementChild.className)).toBe('w-full flex flex-col');
    });

    it('maps maxWidth, falling back to medium for anything unknown', () => {
        const cases = [['full', 'none'], ['wide', '1280px'], ['narrow', '640px'], ['nonsense', '960px']];
        for (const [maxWidth, expected] of cases) {
            const { container } = render(
                <AppRenderer definition={definitionWith(PLAIN_SECTION, { maxWidth })} screenId="scr_1" mode="run" />,
            );
            expect(container.querySelector('.app-runtime').firstElementChild.style.maxWidth).toBe(expected);
        }
    });

    it('carries height through a tab strip, five links deep', () => {
        const definition = definitionWith(FILL_TABS);
        const { container } = render(
            <AppRenderer definition={definition} screenId="scr_1" mode="run" />,
        );
        const list = container.querySelector('[data-app-list]');
        expect(list).toBeTruthy();
        expect(firstBrokenLink(list, container.querySelector('.app-runtime'))).toBe(null);
    });

    it('leaves a tab group that is not filling byte-identical', () => {
        // Every tabs group shipped before the height knob existed renders on
        // this path, so it may gain no layout class at all.
        const plainTabs = {
            ...FILL_TABS,
            id: 'sec_plain_tabs',
            children: [{
                id: 'cmp_tabs',
                type: 'tabs',
                props: { look: 'underline' },
                style: { span: 12, gap: 0, padding: 0 },
                children: [{
                    id: 'cmp_tab', type: 'tab', props: { label: 'Log' }, style: { gap: 0, padding: 0 }, children: [],
                }],
            }],
        };
        const { container } = render(
            <AppRenderer definition={definitionWith(plainTabs)} screenId="scr_1" mode="run" />,
        );
        expect(withoutPartClasses(container.querySelector('[data-app-tabs]').className)).toBe('w-full min-w-0');
        expect(withoutPartClasses(container.querySelector('[role="tabpanel"]').className)).toBe('pt-3');
        expect(withoutPartClasses(container.querySelector('[data-app-tabs] .app-grid').className)).toBe('app-grid');
    });

    it('behaves identically in edit mode — preview == production', () => {
        // EditorNodeWrapper inserts an extra element between the grid cell and the
        // component that run mode does not have (now box-less). While that div was
        // height-opaque, a fill pane collapsed in the editor but worked in
        // preview — the editor lying about what you are building, in a codebase
        // whose stated premise is "preview == production".
        //
        // Walking from the LIST (not the section) is what makes this test
        // meaningful: the divergent div is below the section, so a chain that
        // stops there would pass either way.
        const definition = definitionWith(FILL_SPLIT);
        const chainFor = (mode, NodeWrapper) => {
            const { container } = render(
                <AppEditorProvider app={{ id: 'app_1', definition }}>
                    <AppRenderer definition={definition} screenId="scr_1" mode={mode} NodeWrapper={NodeWrapper} />
                </AppEditorProvider>,
            );
            const list = container.querySelector('[data-app-list]');
            expect(list, `${mode}: list should render`).toBeTruthy();
            return firstBrokenLink(list, container.querySelector('.app-runtime'));
        };

        expect(chainFor('run', undefined)).toBe(null);
        expect(chainFor('edit', EditorNodeWrapper)).toBe(null);
    });
});
