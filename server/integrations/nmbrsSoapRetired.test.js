/**
 * nmbrsSoapRetired.js: a NEW SOAP connection is refused, an existing one is not.
 */

const test = require('node:test');
const assert = require('node:assert');
const { refuseNewSoapSettings, refuseNewSoapConnection } = require('./nmbrsSoapRetired');

const none = async () => null;
const hasSoap = async (key) => (key.startsWith('nmbrs_subdomain') || key.startsWith('nmbrs_token') ? 'x' : null);

test('settings: SOAP fields without an existing SOAP connection are refused with the retirement code', async () => {
    await assert.rejects(refuseNewSoapSettings(none, 'u1', { nmbrsApiMode: 'soap' }), { code: 'nmbrs_soap_retired' });
    await assert.rejects(refuseNewSoapSettings(none, 'u1', { nmbrsEmail: 'a@b.nl' }), { code: 'nmbrs_soap_retired' });
});

test('settings: REST fields, clearing and an existing SOAP connection pass', async () => {
    await refuseNewSoapSettings(none, 'u1', { nmbrsApiMode: 'rest', nmbrsSubscriptionKey: 'k' });
    await refuseNewSoapSettings(none, 'u1', { nmbrsToken: '', nmbrsSubdomain: '', nmbrsApiMode: '' });
    await refuseNewSoapSettings(hasSoap, 'u1', { nmbrsApiMode: 'soap', nmbrsToken: 't' });
});

test('connections: a new nmbrs connection with SOAP fields is answered 400, anything else goes on', () => {
    const answers = [];
    const res = { status(c) { answers.push(c); return this; }, json(b) { answers.push(b.code); } };
    let nexts = 0;
    const next = () => { nexts += 1; };
    refuseNewSoapConnection({ body: { provider: 'nmbrs', secret: { api_mode: 'soap' } } }, res, next);
    assert.deepStrictEqual(answers, [400, 'nmbrs_soap_retired']);
    refuseNewSoapConnection({ body: { provider: 'nmbrs', secret: { api_mode: 'rest', subscription_key: 'k' } } }, res, next);
    refuseNewSoapConnection({ body: { provider: 'slack', secret: { email: 'a@b.nl' } } }, res, next);
    assert.strictEqual(nexts, 2);
});
