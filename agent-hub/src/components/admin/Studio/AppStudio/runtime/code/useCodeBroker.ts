import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NOT_BATCHED, queueRead, unwrapReadResult } from '@/api/dataBatchClient';
import { pageOf } from '../pagination';
import type { RuntimeValue } from '../RuntimeContext';
import { stableStringify } from '../resolveBinding.helpers';
import { contextFor, type ReportFilter } from '../reportClauses';
import { createBroker, type Broker, type BrokerLimits, type BrokerPorts, type MeasuresAnswer, type RecordsPage, type RecordsRead, type Reply } from './capabilityBroker';
import { kindOfReply, pinnedBuild, reportCodeError } from './codeErrorReport';
import { acceptsValue, projectRouteParams } from '@shared/appDefinition/valueShape.mts';
import { actionResult } from './actionResult';
import { createFakeBroker, fakeVars } from './fakeBroker';
import { headlessCalls, headlessCode } from './headlessCode';

/**
 * The capability broker of one placed code component, wired to the app it sits in: its emits
 * run the wired actions through runtime.runAction (with that run's own result), its queries read
 * through the data batch under the viewer's session, its variables write through runtime.setVar
 * and its targets open a screen through runtime.navigate. The editor answers no call at all
 * (`denied`): a code component there is a picture of itself, as a react_block is.
 *
 * Also gives the frame state the instance may read: the current values of the variables it
 * declared and was wired to, under the names the component knows them by. Drawn on its own in the
 * headless renderer, the fake broker (./fakeBroker.ts) answers instead, from the test's mocks. A call the broker
 * refuses on a live page is counted for the watch after going live (./codeErrorReport.ts).
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o: unknown, k: string): unknown => (isObj(o) && Object.hasOwn(o, k) ? o[k] : undefined);

const NO_PORT = Object.assign(new Error('No data transport'), { code: 'failed' });

/** One read through the batch; a transport without the batch cannot serve a code component's query. */
async function batched(appId: string, read: Obj & { id: string }): Promise<unknown> {
    const answer = await queueRead(appId, read);
    if (answer === NOT_BATCHED) throw NO_PORT;
    return unwrapReadResult(answer.result, undefined);
}

type BatchedRead = (appId: string, read: Obj & { id: string }) => Promise<unknown>;

export async function readRecordsVia(appId: string, read: RecordsRead, via: BatchedRead = batched): Promise<RecordsPage> {
    const body = await via(appId, {
        id: `code:records:${stableStringify(read)}`,
        kind: 'records',
        tableId: read.tableId,
        filters: read.filter ?? undefined,
        search: read.search ?? undefined,
        sort: read.sort ?? undefined,
        limit: read.limit,
        total: true,
        ...(read.cursor ? { cursor: read.cursor } : {}),
    });
    const page = pageOf(body);
    return { rows: page.rows as Obj[], cursor: page.nextCursor, total: page.total };
}

export async function readMeasuresVia(appId: string, query: Obj, via: BatchedRead = batched): Promise<MeasuresAnswer> {
    let body: unknown;
    try {
        body = await via(appId, { id: `code:measures:${stableStringify(query)}`, kind: 'measures', ...query });
    } catch (e) {
        if ((e as { code?: unknown } | null)?.code === 'unknown_measure') throw Object.assign(new Error('unknown_measure'), { code: 'unknown_measure' });
        throw e;
    }
    const omitted = own(body, 'omitted');
    // A measure this viewer may not read is left out by the server: to the code that is a refusal, never a silent gap.
    if (Array.isArray(omitted) && omitted.length) throw Object.assign(new Error('unknown_measure'), { code: 'unknown_measure' });
    const rows = own(body, 'rows');
    const asOf = own(body, 'asOf');
    return { rows: Array.isArray(rows) ? rows.filter(isObj) : [], asOf: typeof asOf === 'string' ? asOf : null };
}

/** The ports a broker uses, read from the runtime at the moment of each call. */
export function runtimePorts(appId: string, rt: () => RuntimeValue): BrokerPorts {
    return {
        runAction: (actionId, value) => new Promise((resolve) => {
            const now = rt();
            const index = typeof now.scope.index === 'number' ? now.scope.index : undefined;
            const shape = now.actionResults?.get(actionId);
            const done = (ok: boolean, result?: unknown) => resolve({ ok, result: ok ? actionResult(shape, result) : null });
            Promise.resolve(now.runAction(actionId, { value, item: now.scope.item, index, onSettled: done })).catch(() => done(false));
        }),
        readRecords: (read) => readRecordsVia(appId, read),
        readMeasures: (query) => readMeasuresVia(appId, query),
        setVar: (name, value) => rt().setVar(name, value),
        reportContext: () => {
            const { scope } = rt();
            const screen = isObj(scope.screen) && typeof scope.screen.id === 'string' ? scope.screen.id : null;
            const ui = scope.ui;
            const filters = screen && isObj(ui) && isObj(ui.filters) && isObj(ui.filters[screen]) ? ui.filters[screen] as Record<string, ReportFilter> : undefined;
            return contextFor(filters, null);
        },
        navigate: (screenId, params) => {
            const go = rt().navigate;
            if (typeof go !== 'function') throw NO_PORT;
            go(screenId, params);
        },
    };
}

/** The limits the server handed in with the app (`code.limits`), or none. */
export function limitsOf(appCode: unknown): Partial<BrokerLimits> | null {
    const lim = own(appCode, 'limits');
    if (!isObj(lim)) return null;
    const out: Partial<BrokerLimits> = {};
    for (const k of ['maxInBytes', 'maxOutBytes', 'callsPerSecond', 'callsInFlight', 'queryPageRows'] as const) {
        const v = lim[k];
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v;
    }
    return out;
}

/** The variables an instance may read: declared, wired, under the component's own names. */
export function frameVars(decl: unknown, props: unknown, vars: unknown): Obj {
    const out: Obj = {};
    const declared = own(decl, 'vars');
    for (const [name, target] of Object.entries(isObj(own(props, 'vars')) ? own(props, 'vars') as Obj : {})) {
        if (!isObj(own(declared, name)) || typeof target !== 'string' || !target) continue;
        const value = own(vars, target) ?? null;
        const type = own(own(declared, name), 'type');
        out[name] = !type || acceptsValue(type, value) ? value : null;
    }
    return out;
}

const DENIED: Reply = { ok: false, error: { code: 'denied' } };

interface CodeBrokerInput { appId: string; name: string; props: unknown; runtime: RuntimeValue; placement?: string }

export function useCodeBroker({ appId, name, props, runtime, placement }: CodeBrokerInput) {
    const live = useRef(runtime);
    useLayoutEffect(() => { live.current = runtime; });
    const decl = own(runtime.appCodeComponents, name);
    const limits = useMemo(() => limitsOf(runtime.appCode), [runtime.appCode]);
    // One broker per instance and declaration: its rate window and in-flight count live in it.
    const broker = useRef<Broker | null>(null);
    // Drawn on its own in the headless renderer (./headlessCode.ts): the fake broker answers from the mocks.
    const headless = headlessCode();
    const [draw, setDraw] = useState<{ headless: typeof headless; decl: unknown; vars: Obj } | null>(null);
    useLayoutEffect(() => {
        broker.current = headless
            ? createFakeBroker({
                decl, mocks: headless.mocks, calls: headlessCalls(),
                onVars: (vars) => setDraw({ headless, decl, vars }),
            })
            : createBroker({ decl, props, limits, ports: runtimePorts(appId, () => live.current) });
    }, [decl, props, limits, appId, headless]);
    const editing = runtime.mode === 'edit';
    const buildId = pinnedBuild(runtime.appCode);
    const onFrameCall = useCallback(async (data: Obj) => {
        if (!editing && broker.current && (!placement || own(data, 'placement') === placement)) {
            // The placement scopes the relay envelope. Keep the operation schema strict.
            const { placement: _verified, ...operation } = data;
            const answer = await broker.current.handle(placement ? operation : data);
            const kind = answer && !answer.reply.ok ? kindOfReply(answer.reply.error.code) : null;
            if (kind) reportCodeError(appId, { component: name, buildId, kind });
            return answer;
        }
        const id = own(data, 'id');
        return own(data, 'type') === 'bf-call' && typeof id === 'number' ? { id, reply: DENIED } : null;
    }, [editing, appId, name, buildId, placement]);
    const mockVars = headless && draw?.headless === headless && draw.decl === decl ? draw.vars : null;
    const varsJson = JSON.stringify(headless ? mockVars ?? fakeVars(decl, headless.mocks) : frameVars(decl, props, runtime.scope.vars));
    const route = useMemo(() => {
        const params = own(decl, 'routeParams');
        return isObj(params) ? projectRouteParams(params, own(runtime.scope.screen, 'params')) : undefined;
    }, [decl, runtime.scope.screen]);
    const frameState = useMemo(() => ({ vars: JSON.parse(varsJson) as Obj, strings: {}, ...(route ? { route } : {}) }), [varsJson, route]);
    return { onFrameCall, frameState };
}
