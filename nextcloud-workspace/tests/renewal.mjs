import assert from 'node:assert/strict'

// Use the real outer launcher and the current product, with just the issuer
// delayed. Do not send a chat message to obtain a conversation ID.
export async function testRenewal({ page, frame }, issuer) {
  const post = data => page.evaluate(message =>
    document.querySelector('iframe').contentWindow.postMessage({ version: 1, ...message }, location.origin), data)
  const wait = type => page.waitForFunction(value => window.receipts.includes(value), type, { timeout: 5000 })
  const clearReceipts = () => page.evaluate(() => { window.receipts = [] })
  await frame.evaluate(() => {
    window.clears = []
    window.closedIds = []
    addEventListener('message', e => {
      if (e.data.type === 'onespace:document-close') window.closedIds.push(e.data.id)
      if (e.data.type === 'onespace:context' && e.data.context === null) window.clears.push(e.data.id)
    })
    history.replaceState(null, '', '/app/d/00232dc1-ce29-4317-a158-12037a5d6aec')
  })
  await clearReceipts()
  await post({ type: 'onespace:hello' })
  await wait('bee-flow:ready')
  const stop = id => post({ type: 'onespace:context', context: null, id })
  await stop('before')
  await frame.waitForFunction(() => window.clears.includes('before'), null, { timeout: 3000 })

  const gate = Promise.withResolvers()
  await page.route(issuer + '/apps/beeflow_link/session', async route => {
    await gate.promise
    await route.continue()
  }, { times: 1 })
  await clearReceipts()
  try {
    await frame.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await wait('bee-flow:workspace-pause')
    assert.ok(await frame.evaluate(() => document.documentElement.hidden && !window.__beeFlowWorkspace.active()))
    await stop('during')
    await post({ type: 'onespace:document-close', id: 'a'.repeat(32) })
    await page.frames().find(f => f.url().startsWith(issuer + '/apps/')).evaluate(() =>
      new Promise(resolve => setTimeout(resolve, 50)))
  } finally { gate.resolve() }
  await wait('bee-flow:workspace-resume')
  await wait('bee-flow:ready')
  await stop('after')
  await frame.waitForFunction(() => window.clears.includes('after'), null, { timeout: 3000 })
  assert.deepEqual(await frame.evaluate(() => window.closedIds), ['a'.repeat(32)])
  assert.deepEqual(await frame.evaluate(() => window.clears), ['before', 'during', 'after'])
  assert.ok(await frame.evaluate(() => !document.documentElement.hidden && window.__beeFlowWorkspace.active()))
  console.log('Passed chat UUID, session privacy and withdrawal during delayed revalidation')
}
