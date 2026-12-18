// SPDX-License-Identifier: AGPL-3.0-or-later
// Local protocol fixture only. Nextcloud and the two installed packages are
// real. The two AppAPI frames below contain no connector, chat or AI client.
import assert from 'node:assert/strict'

const frame='<!doctype html><body class="wp-pane" data-wp-app="app_api">'+
  '<script>window._nc_initial_state=parent._nc_initial_state</script>'+
  '<div id="content"><iframe title="Local test" src="/index.php/apps/app_api/proxy/bee_flow/index.html"></iframe></div>'
const peer=`<!doctype html><meta charset="utf-8"><main>Lokale test zonder taalmodel</main>
<script>
  window.results=[]
  window.current=null
  window.post=data=>top.postMessage({version:1,...data},location.origin)
  addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==top)return
    const data=e.data
    if(data.type==='onespace:hello'){
      post({type:'bee-flow:ready',capabilities:['draft-v1','page-context-v1','page-tools-v1','page-screen-v1','page-flow-v1']})
    }
    if(data.type==='onespace:context'){
      window.current=data.context
      post({type:'bee-flow:context-result',id:data.id,status:data.context?'accepted':'cleared'})
    }
    if(data.type==='onespace:page-action-result')results.push(data)
  })
</script>`

export function panelFrame(path){
  if(/^\/(?:index\.php\/)?apps\/app_api\/embedded\/bee_flow\/main\/?$/.test(path))return frame
  if(path==='/index.php/apps/app_api/proxy/bee_flow/index.html')return peer
}

export async function connectPanel(page){
  await page.locator('#header .wp-bee-trigger').click()
  const box=page.locator('#wp-bee-panel')
  const target=page.frameLocator('#wp-bee-panel > iframe').frameLocator('#content > iframe').locator('main')
  await target.waitFor()
  const host=await (await target.elementHandle()).ownerFrame()
  await box.locator('.wp-access').waitFor({state:'attached'})
  await box.locator('.wp-share-main').click()
  await box.locator('.wp-share-choice:has(input[value=all])').click()
  await box.locator('.wp-share-allow-all').click()
  await host.waitForFunction(()=>window.current?.approval==='all')
  let sequence=0
  async function run(app,selector,value){
    const from=await host.evaluate(()=>window.current)
    assert.equal(from?.app,app,JSON.stringify(from?.controls))
    assert.equal(from.approval,'all')
    assert.ok(from.flow)
    const control=from.controls.find(c=>typeof selector==='string'?c.id===selector:selector.test(c.label))
    assert.ok(control,app+' target '+selector+' missing · '+JSON.stringify(from.controls))
    const id='local'+(++sequence)
    const request={type:'bee-flow:page-action',id,pageId:from.pageId,controlId:control.id,
      kind:control.kind,requiresApproval:false}
    if(value!==undefined)request.value=value
    await host.evaluate(message=>window.post(message),request)
    await host.waitForFunction(id=>window.results.some(r=>r.id===id),id,{timeout:20000})
    const {result,next}=await host.evaluate(id=>({result:window.results.find(r=>r.id===id),next:window.current}),id)
    assert.equal(result?.status,'applied',control.label+' · '+JSON.stringify(result))
    assert.ok(result.nextPageId&&next?.pageId===result.nextPageId&&next.pageId!==from.pageId,control.label+' · missing follow-up')
    assert.equal(await box.locator('.wp-approval').isVisible(),false)
    console.log('OK ·',sequence,app,control.label,'→',next.app)
    return next
  }
  async function shrinkCalendar(previous){
    // After the drawer collapses the old "new event" target is no longer
    // visible. Do not retry its old command or trust a reused control ID.
    const action=previous.controls.find(c=>c.label==='Formulier voor een nieuwe afspraak openen')
    assert.ok(action)
    await page.setViewportSize({width:1440,height:940})
    await host.waitForFunction(id=>window.current?.app==='calendar'&&window.current.pageId!==id&&
      window.current.controls.some(c=>c.label==='Kalendernavigatie openen'),previous.pageId)
    await host.evaluate(message=>window.post(message),{
      type:'bee-flow:page-action',id:'expired',pageId:previous.pageId,
      controlId:action.id,kind:action.kind,requiresApproval:false,
    })
    await host.waitForFunction(()=>window.results.some(r=>r.id==='expired'))
    assert.equal(await host.evaluate(()=>window.results.find(r=>r.id==='expired').status),'stale')
    const pane=page.frameLocator('#wp-stage > iframe.wp-shown')
    assert.equal(await pane.locator('div.event-popover').count(),0)
    // A transient, clipped grid can publish six weekdays. The current view
    // must include the final column without a click or an artificial scroll.
    await pane.locator('.wp-calendar-bookings').waitFor()
    await host.waitForFunction(()=>window.current?.app==='calendar'&&
      window.current.controls.some(c=>c.id==='nav_bookings')&&
      window.current.sections.some(s=>s.label==='Dagen'&&s.items.length===7))
    console.log('OK · Resize invalidates the hidden calendar control without opening an event')
  }
  return {step:run,shrinkCalendar}
}
