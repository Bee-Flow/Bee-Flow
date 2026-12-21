// @vitest-environment node
import { describe, expect, it } from 'vitest';

/**
 * The header's responsive fold is CONTAINER-QUERY CSS — jsdom lays nothing
 * out, so no rendered test can catch its removal. Same answer the studio
 * already uses for contrast (AppStudio.contrast.test.jsx): pin the mechanism
 * as source, so the day someone strips "a few odd Tailwind classes" during a
 * cleanup, this fails instead of the header silently painting over the
 * inspector again at laptop widths.
 *
 * The header is now the shared Studio chrome (Studio artboard 1b, plan P1):
 * kind tile · name · "Saved · v12" · four segments (five in Advanced mode) · "⚠ n to check" ·
 * "View as ▾" · [● LIVE | Publish] · ⋯ — on ONE line; it keeps its
 * @container instead of the artboard's fixed 48px, because it sits between
 * the chat pane and the inspector (recorded deviation). The fold stages
 * changed shape with it:
 *
 *   wide      every control with its words
 *   <1370px   "View as" drops its lead-in. Below 830px secondary labels fold first,
 *             followed by the Preview label, then Edit and Data.
 *   <@4xl     the role label folds away, keeping an eye for role choices. The ⋯ menu, always
 *             mounted, carries "View as role…", ⌘K and version history
 *   Preview   the device switch joins the row, so the secondary labels fold at 1160px
 *             and the View-as capsule at 1040px (a labelled row plus the switch
 *             pushed the ⋯ button onto a row of its own at ~1260px)
 *   1440/1180 the publish pill folds its own two words — that logic lives in
 *             shared/StatusActionPill under the container name "edhead"
 *
 * What must stay true:
 *   - the header is a named @container on one line: it folds and truncates
 *     instead of wrapping the ⋯ button or the publish pill onto a second line
 *   - the segments fold to icons WITHOUT losing their names
 *   - the View-as label folds away and the ⋯ menu can still reach it
 *   - the publish pill delegates its fold to StatusActionPill, whose
 *     FOLD_CLASSES must know the "edhead" container by name
 *   - row 2 wraps too, so the unfolded "All components" ribbon takes its own
 *     line instead of pushing the row over the inspector
 *   - the center column clips horizontal overflow (AppEditorShell), so
 *     nothing can ever paint across the inspector boundary
 */

async function readSource(file: string) {
    const fs = await import('node:fs');
    const path = await import('node:path');
    return fs.readFileSync(path.join(__dirname, file), 'utf8');
}

// The header is EditorHeader.tsx plus the parts under header/ (segments,
// menus, publish pill); the fold is pinned across all of them.
async function readHeader() {
    const files = ['EditorHeader.tsx', 'header/HeaderControls.tsx', 'header/HeaderMenus.tsx'];
    return (await Promise.all(files.map(readSource))).join('\n');
}

async function readShared(file: string) {
    const fs = await import('node:fs');
    const path = await import('node:path');
    return fs.readFileSync(path.resolve(__dirname, '../../../../shared', file), 'utf8');
}

describe('EditorHeader — the responsive fold stays wired', () => {
    it('the header is a named container on one line', async () => {
        const src = await readHeader();
        expect(src).toMatch(/@container\/edhead[^"]*flex[^"]*flex-nowrap|flex[^"]*flex-nowrap[^"]*@container\/edhead/);
    });

    it('keeps Edit and Data named while the secondary labels collapse', async () => {
        const src = await readHeader();
        // sr-only, not hidden: the segment names (four, five in Advanced mode) must survive the fold.
        for (const width of [565, 690, 925]) expect(src).toContain(`@max-[${width}px]/edhead:sr-only`);
        expect(src).toContain('className={fold[priority]}');
    });

    it('the role label folds away below 1060px and the ⋯ menu can still reach it', async () => {
        const src = await readHeader();
        expect(src).toMatch(/@max-\[1060px\]\/edhead:hidden/);
        // The lead-in goes first. When a role can be chosen the icon stays a little longer.
        for (const width of [650, 760, 1370]) expect(src).toContain(`@max-[${width}px]/edhead:hidden`);
        // The ⋯ menu is always mounted and carries the same choice.
        expect(src).toMatch(/view_as_menu/);
        expect(src).toMatch(/version_history/);
        expect(src).toMatch(/command_palette/);
    });

    it('the Preview folds the labels and the View-as capsule a stage earlier, for the device switch', async () => {
        const controls = await readSource('header/HeaderControls.tsx');
        for (const width of [820, 955, 1160]) expect(controls).toContain(`@max-[${width}px]/edhead:sr-only`);
        expect(controls).toContain('previewing ? LABEL_FOLD.preview : LABEL_FOLD.edit');
        const menus = await readSource('header/HeaderMenus.tsx');
        expect(menus).toMatch(/previewing \? '@max-\[1040px\]\/edhead:hidden'/);
        // The switch exists only in the Preview, which is what the early fold is for.
        expect(await readSource('EditorHeader.tsx')).toMatch(/view === 'preview' \? <DeviceSwitch/);
    });

    it('the publish pill folds through StatusActionPill, which knows "edhead"', async () => {
        const src = await readHeader();
        expect(src).toMatch(/containerName="edhead"/);
        const pill = await readShared('StatusActionPill.tsx');
        expect(pill).toMatch(/edhead:\s*Object\.freeze\(\{[^}]*@max-\[1440px\]\/edhead:hidden/);
        expect(pill).toMatch(/edhead:\s*Object\.freeze\(\{[^}]*@max-\[1180px\]\/edhead:hidden/);
    });

    it('row 2 wraps, so the unfolded ribbon takes its own line', async () => {
        const row = await readSource('EditorToolRow.tsx');
        expect(row).toMatch(/flex-wrap/);
        const ribbon = await readSource('ComponentRibbon.tsx');
        expect(ribbon).toMatch(/basis-full/);
    });

    it('the center column clips horizontal overflow (AppEditorShell)', async () => {
        const src = await readSource('AppEditorShell.tsx');
        expect(src).toMatch(/overflow-x-clip/);
    });
});
