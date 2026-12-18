// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional cross-project test. Both real UIs run under a reserved .invalid
// origin, with all traffic, including the test and approval, intercepted.
import assert from 'node:assert/strict'
import {launch,bundle,origin,state} from './fixture/cowork-shell.mjs'
import {offlineHub} from './fixture/cowork-api.mjs'

const dist=process.env.HUB_DIST
assert.ok(dist,'Point HUB_DIST to a local Agent Hub build with the OneSpace Cowork bridge')
const browser=await launch()
try{
  const page=await browser.newPage({locale:'en-GB',timezoneId:'Europe/Amsterdam',serviceWorkers:'block',viewport:{width:1380,height:840}})
  page.setDefaultTimeout(9000)
  const {writes,calls,errors}=await offlineHub(page,dist)
  await page.goto(origin+'/apps/onespace/')
  await page.addScriptTag({content:bundle.output[0].code})
  await page.evaluate(state=>{
    PanelFixture.connectBee(state,()=>({app:'planner',label:'Planner',doc:document,key:'planner'}),()=>{})
  },state)
  await page.locator('.wp-bee-trigger').click()
  const hub=page.frameLocator('#wp-bee-panel > iframe').frameLocator('#content > iframe')
  const cw=key=>page.locator('[data-cw="'+key+'"]')
  const input=hub.locator('#chat-message-input')
  const unsent='An unsent chat message'
  const privateValue='This value must not be sent'
  await cw('entry').waitFor()
  await input.fill(unsent)
  const review=hub.getByTestId('assignment-review')
  const next=hub.getByTestId('assignment-review-next')
  const start=hub.getByTestId('assignment-test-start')
  const approve=hub.getByTestId('assignment-turn-on')
  const record=async()=>{
    await cw('entry').click()
    await cw('start').click()
    await page.locator('#board').click()
    await page.locator('[data-pl-field]').fill(privateValue)
    await page.locator('[data-pl-field]').press('Tab')
    await page.locator('#today').click()
    await cw('finish').click()
    const rows=page.locator('.wp-cw-steps li')
    assert.equal(await rows.count(),3)
    await rows.last().getByRole('button').click()
    await page.locator('#wp-cw-goal').selectOption('summary')
    return rows
  }
  const read=async()=>{
    await cw('create').click()
    await review.waitFor()
    assert.equal(await next.isDisabled(),true)
    await hub.getByText('Mondays at 09:00',{exact:true}).click()
    await next.click()
    await start.waitFor()
    assert.equal(await approve.isVisible(),false)
  }
  const rows=await record()
  assert.deepEqual(writes,[])
  await read()
  const compose='/api/cowork/compose'
  assert.deepEqual(calls(),[compose])
  const brief=writes[0].body.brief
  assert.ok(brief.includes('Planner · Bord'))
  for(const s of [unsent,privateValue,'Vandaag'])assert.ok(!brief.includes(s))
  await hub.getByRole('button',{name:'Back to recording'}).click()
  await cw('create').waitFor()
  assert.equal(await rows.count(),2)
  assert.equal(await page.locator('#wp-cw-goal').inputValue(),'summary')
  await cw('cancel').click()
  await cw('discard').click()
  await input.waitFor()
  assert.equal(await input.evaluate(el=>el.value??el.textContent),unsent)
  console.log('OK · Both UIs preserved the review and the unsent chat. No setup before test.')

  await page.locator('[data-pl-field]').fill('')
  await page.locator('[data-pl-field]').press('Tab')
  await record()
  await read()
  assert.deepEqual(calls(),[compose,compose])
  await start.click()
  await approve.waitFor()
  const beforeApproval=[compose,compose,'/api/cowork','/api/cowork/a1/plan/make']
  assert.deepEqual(calls(),beforeApproval)
  assert.equal(writes[2].body.setup?.steps,true)
  assert.notEqual(writes[2].body.startNow,true)
  assert.deepEqual(writes[2].body.daysOfWeek,['mon'])
  assert.deepEqual(writes[3].body,{background:true})
  assert.equal(await rows.count(),0)
  await approve.click()
  await hub.getByTestId('onespace-cowork').waitFor({state:'hidden'})
  assert.deepEqual(calls(),[...beforeApproval,'/api/cowork/a1/plan/approve'])
  assert.deepEqual(writes[4].body,{fingerprint:'test-fingerprint'})
  // Navigating to the saved Cowork assignment may change the inner frame
  // URL before the final acknowledgement reaches the outer window.
  await page.locator('#wp-cowork[data-phase=idle]').waitFor({state:'attached'})
  assert.equal(await cw('entry').isVisible(),false)
  assert.deepEqual(errors,[])
  console.log('OK · Test holds the last slot. Only explicit activation approves the tested fingerprint (offline).')
}finally{await browser.close()}
