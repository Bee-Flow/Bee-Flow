import { createRequire } from 'node:module';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import PlanCard from './PlanCard';
import type { ComponentProps } from 'react';

/**
 * The approved artifact is BOUNDED server-side before the model ever sees it,
 * and that bounder keeps a fixed set of keys per list and drops any row missing
 * its identity one (tables/fields by `key`, roles by `key`, screens/datasets by
 * `name`). Asserting on what this card emits is therefore not enough — the card
 * used to emit `name` on all five, so its own tests passed while the server
 * discarded every rename and every added row. These run the real bounder.
 */
const require_ = createRequire(import.meta.url);
const { boundPlanArtifact } = require_('../../../../../../../server/appStudio/builderTools.js');
const approved = (plan: Parameters<typeof boundPlanArtifact>[0]) => boundPlanArtifact(plan).plan;

const fieldKeys = (plan: Parameters<typeof boundPlanArtifact>[0]): unknown[] => approved(plan).tables[0].fields.map((row: { key: unknown }) => row['key']);

const PLAN = {
    planId: 'pl-1',
    plan: {
        title: 'Project tracker',
        summary: 'Tracks projects and tasks',
        // The shape the model actually emits, and the only one the bounder keeps.
        tables: [{ key: 'tasks', name: 'Tasks', fields: [{ key: 'status', type: 'text' }, { key: 'due', type: 'date' }] }],
        roles: [{ key: 'admin', label: 'Admin' }],
        datasets: [{ name: 'By status' }],
        screens: [{ name: 'Dashboard', purpose: 'Overview' }],
        openQuestions: ['Should technicians see all tasks or only their own?'],
        phases: [{ label: 'Data model', covers: ['Tasks'] }],
    },
};

describe('PlanCard design (plan.design)', () => {
    const design = {
        direction: 'A warm field tool with one loud number.', preset: 'ember', primary: '#C2410C', font: 'inter', navStyle: 'tabs', surface: 'elevated',
        signatureMoves: ['A hero greeting', 'One gradient tile', 'Cards on a raised band'],
    };

    it('shows nothing for a plan without a design, or with one that holds nothing usable', () => {
        const { container, rerender } = render(<PlanCard pendingPlan={PLAN} onBuild={vi.fn()} onDiscuss={vi.fn()} />);
        expect(container.querySelector('[data-plan-design]')).toBeNull();
        rerender(<PlanCard pendingPlan={{ planId: 'pl-2', plan: { ...PLAN.plan, design: { primary: 'javascript:alert(1)', signatureMoves: 'x', font: 7 } } }} onBuild={vi.fn()} onDiscuss={vi.fn()} />);
        expect(container.querySelector('[data-plan-design]')).toBeNull();
    });

    it('shows the direction, the choices and the signature moves', () => {
        render(<PlanCard pendingPlan={{ planId: 'pl-3', plan: { ...PLAN.plan, design } }} onBuild={vi.fn()} onDiscuss={vi.fn()} />);
        expect(screen.getByText('Look')).toBeInTheDocument();
        expect(screen.getByLabelText('Design direction')).toHaveValue(design.direction);
        expect(screen.getByText('Ember')).toBeInTheDocument(); // the preset by its gallery name
        expect(screen.getByText('#C2410C')).toBeInTheDocument();
        expect(screen.getByText('inter')).toBeInTheDocument();
        expect(screen.getByText('elevated')).toBeInTheDocument();
        for (const move of design.signatureMoves) expect(screen.getByText(move)).toBeInTheDocument();
    });

    it('approves the design with the plan, the edited direction included, and the server keeps it', async () => {
        const onBuild = vi.fn();
        render(<PlanCard pendingPlan={{ planId: 'pl-4', plan: { ...PLAN.plan, design } }} onBuild={onBuild} onDiscuss={vi.fn()} />);
        const direction = screen.getByLabelText('Design direction');
        await userEvent.clear(direction);
        await userEvent.type(direction, 'Calm and dense.');
        await userEvent.click(screen.getByText('Build it'));
        const kept = approved(onBuild.mock.calls[0][0]);
        expect(kept.design).toEqual({ ...design, direction: 'Calm and dense.' });
    });
});

describe('PlanCard', () => {
    it('renders every section plus the open questions', () => {
        render(<PlanCard pendingPlan={PLAN} onBuild={vi.fn()} onDiscuss={vi.fn()} />);
        expect(screen.getByText('Screens')).toBeInTheDocument();
        expect(screen.getByText('Data')).toBeInTheDocument();
        expect(screen.getByText('Roles')).toBeInTheDocument();
        expect(screen.getByText('Datasets')).toBeInTheDocument();
        expect(screen.getByText(/technicians see all tasks/i)).toBeInTheDocument();
    });

    it('edits a field then Build it approves the EDITED artifact', async () => {
        const onBuild = vi.fn();
        render(<PlanCard pendingPlan={PLAN} onBuild={onBuild} onDiscuss={vi.fn()} />);

        // Rename the "status" field to "state".
        const field = screen.getByDisplayValue('status');
        fireEvent.change(field, { target: { value: 'state' } });

        await userEvent.click(screen.getByText('Build it'));

        expect(onBuild).toHaveBeenCalledTimes(1);
        const edited = onBuild.mock.calls[0][0];
        // Through the real bounder: the rename SURVIVES to the server.
        expect(approved(edited).tables[0].fields.map((f: { key: unknown }) => f.key)).toEqual(['state', 'due']);
        // Untouched slices ride along unchanged.
        expect(edited.phases).toEqual(PLAN.plan.phases);
    });

    it('lets a field name hold an underscore and be emptied while typing, and makes the key on blur', async () => {
        const user = userEvent.setup();
        const onBuild = vi.fn();
        render(<PlanCard pendingPlan={PLAN} onBuild={onBuild} onDiscuss={vi.fn()} />);

        const field = screen.getByDisplayValue('due');
        await user.type(field, '_');
        expect(field).toHaveValue('due_');
        await user.type(field, 'date');
        await user.tab();
        expect(field).toHaveValue('due_date');

        await user.clear(field);
        expect(field).toHaveValue('');
        await user.type(field, 'Due Date');
        expect(field).toHaveValue('Due Date');
        await user.tab();
        expect(field).toHaveValue('due_date');

        await user.click(screen.getByText('Build it'));
        expect(fieldKeys(onBuild.mock.calls[0][0])).toEqual(['status', 'due_date']);
    });

    it('slugs a field name that is still being typed when Build it is used', () => {
        const onBuild = vi.fn();
        render(<PlanCard pendingPlan={PLAN} onBuild={onBuild} onDiscuss={vi.fn()} />);
        fireEvent.change(screen.getByDisplayValue('due'), { target: { value: 'Due Date' } });
        fireEvent.click(screen.getByText('Build it'));
        expect(fieldKeys(onBuild.mock.calls[0][0])).toEqual(['status', 'due_date']);
    });

    it('adds and removes rows before approving', async () => {
        const user = userEvent.setup();
        const onBuild = vi.fn();
        render(<PlanCard pendingPlan={PLAN} onBuild={onBuild} onDiscuss={vi.fn()} />);

        // Add a role via its inline form.
        const addRole = screen.getByPlaceholderText('Add role');
        await user.clear(addRole);
        await user.type(addRole, 'Technician');
        fireEvent.keyDown(addRole, { key: 'Enter' });

        // Remove the "By status" dataset.
        await userEvent.click(screen.getByLabelText('Remove By status'));

        await userEvent.click(screen.getByText('Build it'));
        const edited = onBuild.mock.calls[0][0];
        // The added role survives bounding — it used to be dropped for having
        // no key, and the app was built with only the roles the model wrote.
        expect(approved(edited).roles.map((r: { label: unknown }) => r.label)).toEqual(['Admin', 'Technician']);
        expect(edited.datasets).toEqual([]);
    });

    it('Discuss focuses the composer, not a build', async () => {
        const onBuild = vi.fn();
        const onDiscuss = vi.fn();
        render(<PlanCard pendingPlan={PLAN} onBuild={onBuild} onDiscuss={onDiscuss} />);
        await userEvent.click(screen.getByText('Discuss'));
        expect(onDiscuss).toHaveBeenCalledTimes(1);
        expect(onBuild).not.toHaveBeenCalled();
    });

    it('keeps a half-typed "Add field" with its own table when another table is deleted', async () => {
        const user = userEvent.setup();
        const onBuild = vi.fn();
        const twoTables = {
            planId: 'pl-3',
            plan: {
                ...PLAN.plan,
                tables: [
                    { key: 'tasks', name: 'Tasks', fields: [{ key: 'status', type: 'text' }] },
                    { key: 'people', name: 'People', fields: [{ key: 'email', type: 'text' }] },
                ],
            },
        };
        render(<PlanCard pendingPlan={twoTables} onBuild={onBuild} onDiscuss={vi.fn()} />);

        // Start adding a field to the SECOND table, then delete the first one.
        const addField = screen.getAllByPlaceholderText('Add field');
        await user.clear(addField[1]);
        await user.type(addField[1], 'phone');
        await userEvent.click(screen.getByLabelText('Remove Tasks'));

        // The surviving table keeps its own (empty) add box — the typed text
        // must not slide up from the deleted row.
        const remaining = screen.getAllByPlaceholderText('Add field');
        expect(remaining).toHaveLength(1);
        expect(remaining[0]).toHaveValue('phone');
        expect(screen.getByDisplayValue('People')).toBeInTheDocument();

        // …and committing it lands on the table the user was typing under.
        fireEvent.keyDown(remaining[0], { key: 'Enter' });
        await userEvent.click(screen.getByText('Build it'));
        const edited = onBuild.mock.calls[0][0];
        expect(approved(edited).tables.map((t: { name: unknown }) => t.name)).toEqual(['People']);
        expect(approved(edited).tables[0].fields.map((f: { key: unknown }) => f.key)).toEqual(['email', 'phone']);
    });

    it('re-seeds when a new plan (different planId) arrives', () => {
        const { rerender } = render(<PlanCard pendingPlan={PLAN} onBuild={vi.fn()} onDiscuss={vi.fn()} />);
        expect(screen.getByDisplayValue('Project tracker')).toBeInTheDocument();

        rerender(<PlanCard
            pendingPlan={{ planId: 'pl-2', plan: { title: 'Ticket system', tables: [], roles: [], datasets: [], screens: [] } }}
            onBuild={vi.fn()}
            onDiscuss={vi.fn()}
        />);
        expect(screen.getByDisplayValue('Ticket system')).toBeInTheDocument();
    });
});

/**
 * The exact way the edits were lost: the card wrote `name` on tables, fields
 * and roles, and the bounder keeps those lists by `key` (dropping any row
 * without one) and reads a role's human name from `label`. So a rename did
 * nothing and an added row vanished — silently, because the card still showed
 * the edit and the build simply used the model's own plan.
 */
describe('PlanCard — every edit survives the server-side bounding', () => {
    const build = (plan: ComponentProps<typeof PlanCard>['pendingPlan']) => {
        const onBuild = vi.fn();
        render(<PlanCard pendingPlan={plan} onBuild={onBuild} onDiscuss={vi.fn()} />);
        return { onBuild, approve: () => { fireEvent.click(screen.getByText('Build it')); return approved(onBuild.mock.calls[0][0]); } };
    };

    it('an added table reaches the server', async () => {
        const user = userEvent.setup();
        const { approve } = build(PLAN);
        const add = screen.getByPlaceholderText('Add table');
        await user.clear(add);
        await user.type(add, 'Invoices');
        fireEvent.keyDown(add, { key: 'Enter' });
        expect(approve().tables.map((t: { name: unknown }) => t.name)).toEqual(['Tasks', 'Invoices']);
    });

    it('a renamed role reaches the server', () => {
        const { approve } = build(PLAN);
        fireEvent.change(screen.getByDisplayValue('Admin'), { target: { value: 'Owner' } });
        expect(approve().roles.map((r: { label: unknown }) => r.label)).toEqual(['Owner']);
    });

    it('a renamed table reaches the server', () => {
        const { approve } = build(PLAN);
        fireEvent.change(screen.getByDisplayValue('Tasks'), { target: { value: 'Jobs' } });
        expect(approve().tables.map((t: { name: unknown }) => t.name)).toEqual(['Jobs']);
    });

    /**
     * A table the model emitted WITHOUT a key would be dropped by the bounder
     * whatever the user did to it — so renaming one mints a key rather than
     * letting the edit take the whole table down with it.
     */
    it('renaming a keyless table gives it one instead of losing it', () => {
        const keyless = { planId: 'pl-k', plan: { ...PLAN.plan, tables: [{ name: 'Tasks', fields: [] }] } };
        const { approve } = build(keyless);
        fireEvent.change(screen.getByDisplayValue('Tasks'), { target: { value: 'Jobs' } });
        const out = approve();
        expect(out.tables.map((t: { name: unknown }) => t.name)).toEqual(['Jobs']);
        expect(out.tables[0].key).toBeTruthy();
    });
});

describe('PlanCard redesign moves (screens[].moves)', () => {
    const moves = [{ from: 'Loose filters at the top', to: 'One Filters card above the list' }];

    it('shows each move under its screen and approves them with the plan, kept by the server', async () => {
        const onBuild = vi.fn();
        const plan = { ...PLAN.plan, screens: [{ name: 'Dashboard', purpose: 'Overview', contents: [], moves }] };
        render(<PlanCard pendingPlan={{ planId: 'pl-moves', plan }} onBuild={onBuild} onDiscuss={vi.fn()} />);
        expect(screen.getByText('Loose filters at the top → One Filters card above the list')).toBeInTheDocument();
        await userEvent.click(screen.getByText('Build it'));
        expect(approved(JSON.parse(JSON.stringify(onBuild.mock.calls[0][0]))).screens[0].moves).toEqual(moves);
    });

    it('shows no move list for a screen without moves', () => {
        const { container } = render(<PlanCard pendingPlan={PLAN} onBuild={vi.fn()} onDiscuss={vi.fn()} />);
        expect(container.querySelector('[data-plan-moves]')).toBeNull();
    });
});
