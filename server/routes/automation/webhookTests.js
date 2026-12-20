// @typecheck strict
'use strict';

const { Router } = require('express');
const { validate } = require('../../core/http/validate');
const { bodyOf } = require('../../core/http/schemaParts');
const { ExpectedRevision } = require('../../usecases/automation/editorDraft');
const { assertCurrentDraft, draftRevision } = require('../../shared/automation/draftRevision');
const { hasDraftWebhook } = require('../../usecases/automation/webhookTestAccess');
const store = require('../../stores/automationStore');
const { createWebhookTest, revokeWebhookTest } = require('../../stores/automationStore/webhookTests');
const { makeAutomationAccess } = require('../../automation/access');
const { webhookUrlForSlug } = require('../../automation/publicUrl');
const { perUserRateLimit } = require('../../utils/perUserRateLimit');
const { envInt } = require('../../utils/envNumber.mts');

const router = Router();
const access = makeAutomationAccess({ store });
const TestBody = bodyOf({ expectedRevision: ExpectedRevision }, 'Issuing a single-use webhook test address');
const limit = perUserRateLimit({
    name: 'automation-webhook-test', windowMs: 60_000, max: envInt('AUTOMATION_RUN_TRIGGER_RPM', 30, { min: 1 }),
});

router.post('/:id/webhook/:slug/test-address', limit, validate({ body: TestBody }), async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const automation = await store.getAutomation(String(req.params.id));
    if (!automation) return res.status(404).json({ error: 'Not found' });
    if (!await access.guard(req, res, automation, 'edit') || !req.session.user) return;
    assertCurrentDraft(automation, req.body.expectedRevision);
    const webhooks = await store.getWebhooksForAutomation(automation.id);
    const hook = webhooks.find(w => w.id === req.params.slug);
    if (!hook) return res.status(404).json({ error: 'Webhook not found' });
    if (!await hasDraftWebhook(automation, hook.triggerStepId)) {
        return res.status(409).json({ error: 'This webhook has no matching draft trigger.', code: 'webhook_trigger_missing' });
    }
    const test = await createWebhookTest({
        automationId: automation.id, webhookId: hook.id, revision: draftRevision(automation), createdBy: req.session.user.id,
    });
    if (!test) return res.status(409).json({ error: 'The draft or webhook changed.', code: 'automation_changed' });
    return res.json({ ...test, url: webhookUrlForSlug(test.id, req) });
});

router.delete('/:id/webhook/:slug/test-address/:testId', async (req, res) => {
    const automation = await store.getAutomation(req.params.id);
    if (!automation) return res.status(404).json({ error: 'Not found' });
    if (!await access.guard(req, res, automation, 'edit')) return;
    await revokeWebhookTest(automation.id, req.params.slug, req.params.testId);
    return res.json({ ok: true });
});

module.exports = router;
