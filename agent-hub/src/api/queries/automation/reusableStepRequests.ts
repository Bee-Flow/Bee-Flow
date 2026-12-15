import { apiFetch, type ApiBody } from '@/api/typedRequest';
import type { AutomationApiError } from '@/hooks/useAutomationApi.types2';
import { errorBody, safeText } from '@/hooks/useAutomationApi.helpers';

// A missing step router is different from a temporarily unreachable one.
async function readStep<T>(request: Promise<Response>): Promise<T> {
    const response = await request;
    if (!response.ok) {
        const err: AutomationApiError = new Error((await safeText(response)) || 'Could not load steps');
        err.status = response.status;
        throw err;
    }
    return response.json();
}

async function writeStep<T = unknown>(response: Response): Promise<T> {
    if (!response.ok) {
        const { message, code, details, managed } = await errorBody(response);
        const err: AutomationApiError = new Error(message || 'Could not save step');
        err.status = response.status;
        if (code) err.code = code;
        if (details) err.details = details;
        if (managed) err.managed = managed;
        throw err;
    }
    return response.json();
}

// The builder supplies the same draft and sharing callbacks for both kinds
// of documents. Only standalone steps go through this router.
export const reusableStepRequests = {
    listSteps: <T = unknown>() => readStep<T>(apiFetch('GET /api/step')),
    getStep: (id: string) => readStep(apiFetch('GET /api/step/{id}', { params: { id } })),
    async createStep(body: unknown) {
        const response = await apiFetch('POST /api/step', { body: body as ApiBody<'POST /api/step'> });
        return writeStep(response);
    },
    async updateStep<T = unknown>(id: string, body: unknown) {
        const response = await apiFetch('PUT /api/step/{id}', {
            params: { id }, body: body as ApiBody<'PUT /api/step/{id}'>,
        });
        return writeStep<T>(response);
    },
    async deleteStep(id: string) {
        const response = await apiFetch('DELETE /api/step/{id}', { params: { id } });
        return writeStep(response);
    },
    async publishStep<T = unknown>(id: string) {
        const response = await apiFetch('POST /api/step/{id}/publish', { params: { id } });
        return writeStep<T>(response);
    },
    async setStepSharing<T = unknown>(id: string, body: unknown) {
        const response = await apiFetch('PUT /api/step/{id}/sharing', {
            params: { id }, body: body as ApiBody<'PUT /api/step/{id}/sharing'>,
        });
        return writeStep<T>(response);
    },
    async setStepExpose<T = unknown>(id: string, exposeAsTool: boolean) {
        const response = await apiFetch('PUT /api/step/{id}/expose', { params: { id }, body: { exposeAsTool } });
        return writeStep<T>(response);
    },
    listStepVersions: (id: string) => readStep(apiFetch('GET /api/step/{id}/versions', { params: { id } })),
    async testStep(id: string, inputs: ApiBody<'POST /api/step/{id}/test'>['inputs']) {
        const response = await apiFetch('POST /api/step/{id}/test', { params: { id }, body: { inputs } });
        return writeStep(response);
    },
};
