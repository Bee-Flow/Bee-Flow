import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonAnswer } from '@/test/http';
import { renderWithClient } from '@/test/render';
import type { GoLiveView } from '../tests/goLiveApi';
import PublishModal from './PublishModal';
import type { PublishPayload } from './PublishModal.types';

const READY = 'Ready to publish.';
const NEEDS_ORG = /The app owner has no organization/;
const NO_ORG = 'Cannot publish: owner has no organisation';
const publish = () => screen.getByRole('button', { name: 'Publish' });
const audience = (name: RegExp) => screen.getByRole('radio', { name });

interface Options {
    hasOrganization?: boolean;
    refuse?: boolean;
    groups?: string[];
    requiresAck?: boolean;
    secondPerson?: boolean;
}

function open(options: Options) {
    const user = userEvent.setup();
    const onPublished = vi.fn();
    const onFlush = vi.fn(async () => ({ ok: true }));
    const payloads: PublishPayload[] = [];
    const previews: string[][] = [];
    const runs: unknown[] = [];
    const approvals: unknown[] = [];
    const key = 'table_wider:sales:orders.read';
    const stage = { ...options };
    const view = (): GoLiveView => ({
        outcome: stage.secondPerson ? 'needs_second_person' : stage.requiresAck ? 'needs_ack' : 'pass',
        sentence: stage.requiresAck ? 'Acknowledge this change.' : READY,
        ...(stage.hasOrganization !== undefined && { hasPublishingOrganization: stage.hasOrganization }),
        policy: { policy: stage.secondPerson ? 'block' : 'warn', source: 'default', defaultPolicy: 'warn', orgMinimum: null, appPolicy: null },
        exempt: false,
        lines: stage.requiresAck ? [{ code: 'table_wider', key, need: 'ack', text: 'Sales can read orders.' }] : [],
        missingAcks: stage.requiresAck ? [key] : [], missingReasons: [], fingerprint: previews.at(-1)?.length ? 'b'.repeat(64) : 'a'.repeat(64),
        impact: { changes: [], typeChanges: [] }, round: null, tests: [],
    });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        const path = String(url).split('?')[0];
        if (path.endsWith('/golive')) {
            const groups = new URL(String(url), 'https://test.invalid').searchParams.get('sharedGroups');
            previews.push(JSON.parse(groups ?? 'null'));
            return jsonAnswer(view());
        }
        if (path.endsWith('/golive/run')) runs.push(JSON.parse(String(init?.body)));
        if (path.endsWith('/golive/approval')) approvals.push(JSON.parse(String(init?.body)));
        if (path.endsWith('/auth/groups')) return jsonAnswer(stage.groups?.map(name => ({ name, id: 'group_' + name })) ?? []);
        if (path.endsWith('/auth/users')) return jsonAnswer([]);
        if (path.endsWith('/schema')) return jsonAnswer({ model: { tables: [] }, modelVersion: 1 });
        if (path.endsWith('/members')) return jsonAnswer({ members: [] });
        if (path.endsWith('/publish') && init?.method === 'PATCH') {
            const payload = JSON.parse(String(init.body)) as PublishPayload;
            payloads.push(payload);
            if (stage.refuse && !payload.sharedGroups?.length) return jsonAnswer({ error: NO_ORG }, 400);
            return jsonAnswer({ ...payload, publishedVersion: 1 });
        }
        return jsonAnswer({});
    });
    const app = { id: 'app_audience', name: 'Overview', isPublished: false, sharedGroups: [] };
    renderWithClient(<PublishModal open app={app} onPublished={onPublished} onFlush={onFlush} />);
    return { user, onPublished, onFlush, stage, payloads, previews, runs, approvals, key };
}

afterEach(() => vi.unstubAllGlobals());

describe('Publish audience for an app without an organization', () => {
    it('says what to do before publication, without offering a nonexistent group or claiming the app is ready', async () => {
        const { user, onFlush, onPublished, payloads } = open({ hasOrganization: false });
        await user.click(audience(/Entire organization/));
        expect(await screen.findByText(NEEDS_ORG)).toHaveTextContent('Ask an administrator');
        expect(await screen.findByTestId('golive-tab')).toBeVisible();
        expect(screen.queryByText(READY)).toBeNull();
        expect(screen.queryByText(/To share with a smaller audience/)).toBeNull();
        expect(publish()).toBeDisabled();
        expect(publish()).toHaveAccessibleDescription('Publishing to everyone requires an organization.');
        await user.click(audience(/Specific groups/));
        expect(await screen.findByText(/No groups are available here/)).toBeVisible();
        expect(screen.queryByText(/publish to the entire organization/i)).toBeNull();
        expect(publish()).toBeDisabled();
        expect(onFlush).not.toHaveBeenCalled();
        expect(onPublished).not.toHaveBeenCalled();
        expect(payloads).toEqual([]);
    });

    it('can still publish to a group from one organization after all the original checks', async () => {
        const { user, payloads, onPublished, key } = open({ hasOrganization: false, groups: ['Sales'], requiresAck: true });
        await user.click(audience(/Entire organization/));
        expect(await screen.findByText(/choose Specific groups/)).toBeVisible();
        expect(await screen.findByText('Acknowledge this change.')).toBeVisible();
        expect(publish()).toBeDisabled();
        await user.click(audience(/Specific groups/));
        await user.click(await screen.findByRole('checkbox', { name: 'Sales' }));
        expect(screen.queryByText(NEEDS_ORG)).toBeNull();
        expect(publish()).toBeDisabled();
        const line = within(await screen.findByTestId('golive-line'));
        await user.click(line.getByRole('checkbox'));
        expect(publish()).toBeEnabled();
        await user.click(publish());
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(payloads).toEqual([{ isPublished: true, sharedGroups: ['group_Sales'], goLiveAcks: [key], expectedFingerprint: 'b'.repeat(64) }]);
    });

    it('allows the whole organization when the app or the owner’s group provides it', async () => {
        const { user, onPublished, payloads } = open({ hasOrganization: true });
        await user.click(audience(/Entire organization/));
        expect(await screen.findByText(READY)).toBeVisible();
        expect(publish()).toBeEnabled();
        await user.click(publish());
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(payloads).toEqual([{ isPublished: true, sharedGroups: [], expectedFingerprint: 'a'.repeat(64) }]);
    });

    it('checks, runs and requests a second person for exactly the selected audience', async () => {
        const { user, previews, runs, approvals, key } = open({ groups: ['Sales'], requiresAck: true, secondPerson: true });
        await user.click(audience(/Entire organization/));
        await screen.findByTestId('golive-tab');
        await user.click(audience(/Specific groups/));
        await user.click(await screen.findByRole('checkbox', { name: 'Sales' }));
        await user.click(await screen.findByRole('button', { name: /Publish anyway/ }));
        const sharedGroups = ['group_Sales'];
        await waitFor(() => expect(approvals).toEqual([{ keys: [key], sharedGroups, fingerprint: 'b'.repeat(64) }]));
        expect(previews).toEqual([[], sharedGroups]);
        await user.click(await screen.findByRole('button', { name: 'Run every test' }));
        await waitFor(() => expect(runs).toEqual([{ sharedGroups }]));
    });

    it('drops acknowledgements when a checked group changes, even for an identical line', async () => {
        const { user } = open({ groups: ['Sales', 'Planning'], requiresAck: true });
        await user.click(audience(/Specific groups/));
        await user.click(await screen.findByRole('checkbox', { name: 'Sales' }));
        await user.click(within(await screen.findByTestId('golive-line')).getByRole('checkbox'));
        expect(publish()).toBeEnabled();
        await user.click(screen.getByRole('checkbox', { name: 'Planning' }));
        expect(within(await screen.findByTestId('golive-line')).getByRole('checkbox')).not.toBeChecked();
        expect(publish()).toBeDisabled();
    });

    it('keeps a late refusal in the dialog and lets the owner recheck without publishing automatically', async () => {
        const { user, stage, onPublished, payloads } = open({ refuse: true });
        await user.click(audience(/Entire organization/));
        await screen.findByText(READY);
        await user.click(publish());
        expect(await screen.findByText(NEEDS_ORG)).toBeVisible();
        expect(screen.queryByText(READY)).toBeNull();
        expect(screen.queryByText(NO_ORG)).toBeNull();
        expect(onPublished).not.toHaveBeenCalled();
        expect(publish()).toBeDisabled();
        await user.click(audience(/Private/));
        await user.click(audience(/Entire organization/));
        expect(screen.getByText(NEEDS_ORG)).toBeVisible();
        stage.refuse = false;
        stage.hasOrganization = true;
        await user.click(screen.getByRole('button', { name: 'Check again' }));
        await screen.findByText(READY);
        expect(publish()).toBeEnabled();
        expect(payloads).toHaveLength(1);
        await user.click(publish());
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(payloads).toHaveLength(2);
    });
});
