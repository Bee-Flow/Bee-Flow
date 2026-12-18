// SPDX-License-Identifier: AGPL-3.0-or-later
// Exercise the real consent panel and both frame boundaries with inert local
// fixtures. No account, external requests, connector process or AI model.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {chromium,firefox,webkit} from 'playwright'

const root=fileURLToPath(new URL('../',import.meta.url))
const [bundle]=await build({configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},
  build:{write:false,lib:{entry:'src/assistant/bee.js',name:'OneSpaceTest',formats:['iife']}}})
const engine=process.env.BROWSER||'chromium'
const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const browser=await ({chromium,firefox,webkit})[engine].launch({executablePath:process.env[engine.toUpperCase()+'_PATH']||(engine==='chromium'&&existsSync(local)?local:undefined)})
const origin='https://onespace.invalid'
const app='/apps/app_api/embedded/bee_flow/main'
const compose='/apps/app_api/proxy/bee_flow/index.html'
const id='app_api_bee_flow_main'
const state={user:'fixture',panel:{id,provider:'onespace_beeflow'},links:{[id]:app},apps:[{id,app:'app_api',href:app}]}
const capabilities=['draft-v1','page-context-v1','page-tools-v1','page-screen-v1','page-flow-v1']
const css=readFileSync(root+'onespace_beeflow/css/integrations.css','utf8')
const home='<!doctype html><style>'+css+`
  body{--wp-font:sans-serif;--wp-paper:white;--wp-ink:#111;--wp-line:#888;--wp-base:#1859ba;--wp-rail-width:0px;--wp-shell-offset:48px;--wp-bottom:0px}
  #content{width:460px}button,input,a{min-height:30px}.wp-assistant-logo{width:20px}
</style><body class="wp-shell wp-modern" id="body-user"><header id="header"><div class="header-end"></div></header><main id="content"></main>`
const outer=`<!doctype html><body class="wp-pane" data-wp-app="app_api">
<script>window._nc_initial_state=new Map([['#initial-state-onespace-navigation',${JSON.stringify(state)}]])</script>
<div id="content"><iframe src="${compose}"></iframe></div>`
const hub=`<!doctype html><body><main>Fixture</main><script>
  window.events=[]
  window.reply=data=>top.postMessage({version:1,...data},location.origin)
  addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==top)return
    events.push(e.data)
    if(e.data.type==='onespace:hello')reply({type:'bee-flow:ready',capabilities:${JSON.stringify(capabilities)}})
    if(e.data.type==='onespace:context')reply({type:'bee-flow:context-result',id:e.data.id,status:e.data.context?'accepted':'cleared'})
  })
  history.replaceState({},'','/app/d/012abcde')
</script>`

// One recognisable presentation field per supported reader. The added
// generic app demonstrates that previously unknown apps get the same policy.
const overview='<div id="onespace-home"><div class="wp-resume"><div class="wp-caption"><strong>Alpha.md</strong></div></div><div class="wp-row"><div class="wp-col-name"><strong>Beta.pdf</strong></div></div></div>'
const forecast='<h1>Forecast</h1><p>Weekly view</p><button id="week" type="button">Next week</button><input id="forecast" type="search" placeholder="Find forecast">'
const talk='<div class="app-talk"><div class="conversation-header__text"><span class="title">Workshop</span></div><div class="conversations-search"><input type="search"></div></div>'
const clients={
  home:overview,
  files:'<div class="app-files"><span class="files-list__row-name-text">Meeting.pdf</span></div>',
  mail:'<div class="app-mail"><div class="envelope-list"><div class="envelope"><span class="envelope__subtitle__subject__text">Planning</span></div></div></div>',
  beeflow_mail:'<div id="beeflow-mail"><div class="lijst"><div class="rij"><span class="rij__titel">Discussion</span></div></div></div>',
  calendar:'<div class="app-calendar"><h2 class="fc-toolbar-title">December</h2></div>',
  beeflow_agenda:'<div id="beeflow-agenda"><div class="hoofd"><h2 class="balk__titel">January</h2></div></div>',
  planner:'<div id="wp-planner"><div class="pl-title"><span class="pl-truncate">Sprint</span></div></div>',
  tasks:'<div id="wp-tasks"><div class="wt-name"><h2>Tasks</h2></div></div>',
  bookings:'<div id="wp-bookings"><div class="bk-heading"><h1>Meetings</h1></div></div>',
  spreed:talk,talk,
  contacts:'<div class="app-contacts"><div class="contacts-list"><span class="list-item-content__name">Sam</span></div></div>',
  notes:'<div class="app-notes"><h2 class="note__title">Intake</h2></div>',
  circles:'<h1>Teams</h1>',
  dashboard:'<div id="app-dashboard"><div class="panel--header"><h2>Highlights</h2></div></div>',
  activity:'<div class="app-activity"><span class="activity-entry__content__subject">Uploaded</span></div>',
  photos:'<div class="app-photos"><h2 class="photos-navigation__title__main">Albums</h2></div>',
  office:'<div class="app-office"><span class="template-card__name">Blank document</span></div>',
  richdocuments:'<div class="office-editor"><span class="file-title">Contract</span></div>',
  eurooffice:'<div class="office-editor"><span class="file-title">Brief</span></div>',
  weather:forecast,
}
try{
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:720}})
  p.setDefaultTimeout(9000)
  const unexpected=[]
  p.on('pageerror',err=>unexpected.push(err.message))
  const pages=new Map([['/apps/onespace/',home],[app,outer],[compose,hub]])
  await p.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin&&route.request().method()==='GET'){
      if(pages.has(url.pathname))return route.fulfill({contentType:'text/html',body:pages.get(url.pathname)})
      if(url.pathname==='/apps/app_api/proxy/bee_flow/img/app.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"/>'})
    }
    unexpected.push(url.href)
    return route.abort()
  })
  await p.goto(origin+'/apps/onespace/')
  await p.addScriptTag({content:bundle.output[0].code})
  await p.evaluate(state=>{
    const content=document.querySelector('#content')
    let surface=null
    window.clicks=0
    window.received=[]
    window.panel=OneSpaceTest.connectBee(state,()=>surface,()=>{})
    window.openApp=(app,html)=>{
      surface={app,doc:document,key:app,label:app.toUpperCase(),...window.launcher}
      document.body.dataset.wpApp=app
      content.innerHTML=html+'<p data-private>Hidden content</p><input type="text" value="Hidden input">'
      panel.change(app)
    }
    content.addEventListener('click',e=>{if(e.target.id==='week')window.clicks++})
    window.addEventListener('message',e=>{if(e.data?.id)received.push(e.data.id)})
    window.outerApp=()=>document.querySelector('#wp-bee-panel > iframe').contentWindow
    window.hub=()=>outerApp().document.querySelector('#content > iframe').contentWindow
    window.lastContext=()=>hub().events.filter(e=>e.type==='onespace:context').at(-1)
    window.results=()=>hub().events.filter(e=>e.type==='onespace:page-action-result')
  },state)
  const box=p.locator('#wp-bee-panel')
  const share=box.locator('.wp-share-main'),attach=box.locator('.wp-share-attach')
  const detail=box.locator('.wp-share-detail'),toggle=box.locator('.wp-share-toggle')
  const follow=box.locator('.wp-share-follow'),scope=box.locator('.wp-share-scope')
  const radio=key=>box.locator('.wp-share-options input[type=radio][value="'+key+'"]')
  const advanced=box.locator('.wp-share-advanced summary')
  const choose=key=>box.locator('.wp-share-choice:has(input[type=radio][value="'+key+'"])').click()
  const warning=box.locator('.wp-share-confirm'),allow=box.locator('.wp-share-allow-all')
  const screen=box.locator('.wp-share-screen'),apps=box.locator('.wp-share-apps')
  const once=box.locator('.wp-approval-once'),approve=box.locator('.wp-approval-accept'),deny=box.locator('.wp-approval-deny')
  const frame=p.frameLocator('#wp-bee-panel > iframe').frameLocator('#content > iframe').locator('main')
  const post=data=>frame.evaluate((el,data)=>el.ownerDocument.defaultView.reply(data),data)
  const go=(app,html=clients[app])=>p.evaluate(([app,html])=>openApp(app,html),[app,html])
  const latest=()=>p.evaluate(()=>lastContext()?.context)
  const clicks=()=>p.evaluate(()=>window.clicks)
  const hidden=el=>el.waitFor({state:'hidden'})
  async function context(app,prior){
    await p.waitForFunction(([app,id])=>{
      const c=lastContext()?.context
      return c?.app===app&&(!id||c.pageId!==id)
    },[app,prior?.pageId])
    await box.locator('.wp-sharing').waitFor()
    const c=await latest()
    assert.doesNotMatch(JSON.stringify(c),/Hidden content|Hidden input|Unsaved human text|https?:|example\.invalid|secret|selector|binding|operation|mutation/i)
    return c
  }
  async function outcome(request,status){
    await p.waitForFunction(([id,status])=>results().some(r=>r.id===id&&r.status===status),[request.id,status])
    return p.evaluate(([id,status])=>results().find(r=>r.id===id&&r.status===status),[request.id,status])
  }
  let sequence=0
  function request(c,pattern=/Next week/,extra={}){
    const target=c.controls.find(control=>pattern.test(control.label))
    assert.ok(target,JSON.stringify(c.controls))
    return {type:'bee-flow:page-action',version:1,id:'r'+(++sequence),pageId:c.pageId,
      controlId:target.id,kind:target.kind,requiresApproval:false,...extra}
  }
  async function ask(...args){
    const packet=request(...args)
    await post(packet)
    return packet
  }
  async function applied(c,packet){
    const result=await outcome(packet,'applied')
    const next=await context(c.app,c)
    assert.ok(next.pageId&&next.pageId!==c.pageId)
    assert.equal(result.nextPageId,next.pageId)
    return next
  }
  const stopped=async()=>{
    await p.waitForFunction(()=>lastContext()?.context===null&&!lastContext()?.suspended)
    await hidden(box.locator('.wp-sharing'))
  }
  const openDetails=async()=>{if(!await detail.isVisible())await toggle.click();await detail.waitFor()}
  const closeDetails=async()=>{if(await detail.isVisible())await toggle.click();await hidden(detail)}

  await go('weather')
  await p.locator('.wp-bee-trigger').click()
  await frame.waitFor()
  await share.click()
  await radio('always').waitFor()
  assert.equal(await box.locator('.wp-bee-head h2').textContent(),'Bee Flow')
  assert.equal(await box.locator('.wp-bee-head h2').isVisible(),true)
  assert.equal(await screen.isVisible(),false)
  assert.ok((await detail.boundingBox()).height<300,JSON.stringify(await detail.evaluate(el=>[el.getBoundingClientRect().height,...Array.from(el.children,node=>[node.className,node.getBoundingClientRect().height])])))
  assert.ok(await detail.evaluate(el=>el.clientWidth>=el.scrollWidth))
  assert.equal(await radio('always').isChecked(),true)
  assert.deepEqual(await box.locator('.wp-share-options input[type=radio]').evaluateAll(nodes=>nodes.map(el=>el.value)),['read','always','all'])
  assert.equal(await follow.isChecked(),true)
  assert.equal(await apps.getAttribute('aria-pressed'),'true')
  assert.equal(await screen.getAttribute('aria-pressed'),'false')
  assert.equal(await scope.evaluate(el=>el.open),false)
  assert.equal(await box.locator('.wp-share-mode').isVisible(),false)
  await p.setViewportSize({width:346,height:700})
  assert.ok(await box.evaluate(el=>el.clientWidth>=el.scrollWidth))
  assert.ok(await detail.evaluate(el=>el.clientWidth>=el.scrollWidth))
  assert.equal(await attach.isVisible(),true)
  await p.setViewportSize({width:1366,height:720})
  assert.equal(await radio('always').evaluate(el=>el===document.activeElement),true)
  // Previewing live permissions with arrows must never apply the choice.
  for(const key of ['all','read','always']){
    await p.keyboard.press('ArrowDown')
    assert.equal(await radio(key).evaluate(el=>el===document.activeElement),true)
    assert.equal(await radio('always').isChecked(),true)
    assert.equal(await warning.isVisible(),false)
  }
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await warning.waitFor()
  await p.keyboard.press('Escape')
  assert.equal(await radio('always').isChecked(),true)
  await radio('all').evaluate(el=>el.click())
  assert.equal(await warning.isVisible(),false)
  assert.equal(await radio('always').isChecked(),true)
  await radio('read').evaluate(el=>el.closest('label').click())
  assert.equal(await radio('always').isChecked(),true)
  await p.keyboard.press('Escape')
  await hidden(detail)
  assert.equal(await share.evaluate(el=>el===document.activeElement),true)
  await share.click()
  await follow.evaluate(el=>el.click())
  assert.equal(await follow.isChecked(),true)
  await attach.evaluate(el=>el.click())
  assert.equal(await latest(),undefined)
  await choose('all')
  await warning.waitFor()
  assert.equal(await attach.isDisabled(),true)
  await allow.evaluate(el=>el.click())
  assert.equal(await warning.isVisible(),true)
  await box.locator('.wp-share-cancel-all').click()
  assert.equal(await radio('always').isChecked(),true)
  await attach.click()
  await hidden(detail)
  let c=await context('weather')
  assert.equal(c.approval,'always')
  assert.equal(c.flow,true)
  assert.equal(c.screenOnly,undefined)
  await p.setViewportSize({width:1440,height:940})

  // A correct-shaped event from the wrong browser window, an account swap,
  // a non-chat Hub route or a synthetic MessageEvent cannot open an approval.
  for(const reason of ['source','synthetic','account','route','version']){
    const packet=request(c)
    if(reason==='source')await p.evaluate(data=>window.postMessage(data,location.origin),packet)
    else if(reason==='synthetic')await p.evaluate(data=>window.dispatchEvent(new MessageEvent('message',{data,source:hub(),origin:location.origin})),packet)
    else{
      if(reason==='account')await p.evaluate(()=>{outerApp()._nc_initial_state.get('#initial-state-onespace-navigation').user='another'})
      if(reason==='route')await frame.evaluate(()=>history.replaceState({},'','/app/group'))
      await post({...packet,version:reason==='version'?2:1})
    }
    await p.waitForFunction(id=>received.includes(id),packet.id)
    if(reason==='account')await p.evaluate(()=>{outerApp()._nc_initial_state.get('#initial-state-onespace-navigation').user='fixture'})
    if(reason==='route')await frame.evaluate(()=>history.replaceState({},'','/app/d/012abcde'))
    assert.equal(await approve.isVisible(),false,reason)
    assert.equal(await p.evaluate(id=>results().some(r=>r.id===id),packet.id),false,reason)
  }
  for(const extra of [{selector:'body'},{requiresApproval:'false'},{kind:'fill',value:'https://example.invalid/'},{value:'extra'}]){
    await outcome(await ask(c,/Next week/,extra),'failed')
  }
  const rejected=await ask(c)
  await approve.waitFor()
  assert.equal(await once.isVisible(),false)
  await approve.evaluate(el=>el.click())
  await deny.click()
  await outcome(rejected,'denied')
  await post(rejected)
  await outcome(rejected,'stale')
  assert.equal(await clicks(),0)
  const pending=await ask(c,/Find forecast/,{value:'Proposed'})
  await approve.waitFor()
  await p.locator('#forecast').fill('Unsaved human text')
  await outcome(pending,'stale')
  await hidden(approve)
  c=await context('weather',c)
  assert.equal(await p.locator('#forecast').inputValue(),'Unsaved human text')
  assert.ok(c.controls.every(item=>item.kind!=='fill'))
  await p.locator('#forecast').fill('')
  c=await context('weather',c)
  const first=await ask(c)
  await approve.click()
  c=await applied(c,first)
  assert.equal(await clicks(),1)
  await outcome(await ask(c,/Next week/,{pageId:first.pageId}),'stale')
  console.log('✓ Explicit consent, trusted frame and account, stale actions and manual input')

  for(let i=0;i<3;i++){
    const step=await ask(c)
    await approve.waitFor()
    assert.equal(await once.isVisible(),false)
    await approve.click()
    c=await applied(c,step)
  }
  assert.equal(await clicks(),4)
  const mandatory=await ask(c,/Next week/,{requiresApproval:true})
  await deny.click()
  await outcome(mandatory,'denied')
  for(const value of ['Amsterdam','Utrecht']){
    const fill=await ask(c,/Find forecast/,{value})
    await approve.click()
    c=await applied(c,fill)
    assert.equal(await p.locator('#forecast').inputValue(),value)
    assert.ok(!JSON.stringify(c).includes(value))
    await p.locator('#forecast').fill('')
    c=await context('weather',c)
  }
  await go('another',forecast)
  const other=await context('another')
  assert.equal(other.approval,'always')
  const unrelated=await ask(other)
  await deny.click()
  await outcome(unrelated,'denied')
  await go('weather')
  c=await context('weather',c)
  const returning=await ask(c)
  await approve.click()
  c=await applied(c,returning)
  assert.equal(await clicks(),5)
  console.log('✓ Every change asks again, including repeated actions and app switches')

  await openDetails()
  await advanced.click()
  await screen.click()
  c=await context('weather',c)
  assert.equal(c.screenOnly,true)
  await choose('all')
  await warning.waitFor()
  assert.notEqual((await latest()).approval,'all')
  await allow.click()
  await hidden(warning)
  c=await context('weather',c)
  assert.equal(c.approval,'all')
  await closeDetails()
  c=await applied(c,await ask(c))
  assert.equal(await clicks(),6)
  const forced=await ask(c,/Next week/,{requiresApproval:true})
  await deny.click()
  await outcome(forced,'denied')
  // A real panel round trip on an unrelated form. The newly enabled
  // create button must not inherit the ID of either text field.
  await go('photos','<main><h1>Albums</h1></main><div role="dialog" aria-modal="true"><h2>Nieuw album</h2>'+
    '<form id="album"><label>Naam <input name="name" required></label>'+
    '<label>Omschrijving <textarea></textarea></label><button type="submit">Aanmaken</button></form></div>')
  c=await context('photos',c)
  const descriptionId=c.controls.find(item=>item.label.includes('Omschrijving'))?.id
  assert.match(descriptionId,/^field_\d+_\d+$/)
  await p.evaluate(()=>{
    document.querySelector('#album').addEventListener('submit',e=>{e.preventDefault();window.albumSaved=true})
  })
  c=await applied(c,await ask(c,/Naam/,{value:'Zomeralbum'}))
  assert.equal(c.controls.find(item=>item.label.includes('Omschrijving'))?.id,descriptionId)
  c=await applied(c,await ask(c,/Omschrijving/,{value:'De mooiste reis'}))
  assert.doesNotMatch(JSON.stringify(c),/Zomeralbum|De mooiste reis/)
  assert.equal(await p.locator('#album textarea').inputValue(),'De mooiste reis')
  assert.equal(await p.evaluate(()=>!!window.albumSaved),false)
  const submit=request(c,/Aanmaken/)
  assert.doesNotMatch(submit.controlId,/^field_/)
  await post(submit)
  c=await applied(c,submit)
  assert.equal(await p.evaluate(()=>window.albumSaved),true)
  const seen=new Set([c.pageId])
  for(const app of Object.keys(clients)){
    await go(app)
    c=await context(app,c)
    assert.ok(c.pageId&&!seen.has(c.pageId),app)
    seen.add(c.pageId)
    assert.equal(c.flow,true,app)
    assert.equal(c.approval,'all',app)
    assert.equal(c.screenOnly,true,app)
    assert.ok(c.title||c.sections.length,app)
    assert.ok(Array.isArray(c.controls),app)
  }
  await go('weather',forecast+'<input type="password">')
  await p.waitForFunction(()=>lastContext()?.suspended===true)
  assert.equal(await latest(),null)
  await go('weather')
  c=await context('weather',c)
  assert.equal(c.approval,'all')
  assert.equal(await clicks(),6)

  // A requested app switch is one step, not the end of the question.
  // An unrelated switch must still interrupt an in-flight action.
  await p.evaluate(calendar=>{
    document.body.insertAdjacentHTML('beforeend','<nav id="wp-rail"><div class="wp-pinned"><a data-app="calendar" href="/apps/calendar/"><span>Agenda</span></a></div></nav>')
    window.launcher={
      apps:new Map([['calendar',{name:'Agenda',href:'/apps/calendar/'}]]),
      openApp(target,signal){
        let ready=false
        panel.suspend(target)
        if(!window.holdRoute)setTimeout(()=>{
          if(signal.aborted)return
          openApp(target,calendar)
          ready=true
          setTimeout(()=>panel.resume(document),60)
        },50)
        return {valid:()=>!signal.aborted,ready:()=>ready}
      },
    }
    window.days=0
    document.addEventListener('click',e=>{if(e.target.id==='day')window.days++})
  },'<div class="app-calendar"><h2 class="fc-toolbar-title">December</h2><div class="fc-toolbar"><button id="day">Day view</button></div></div>')
  const busyPage=forecast+Array.from({length:60},(_,i)=>'<button type="button">Item '+i+'</button>').join('')
  await go('weather',busyPage)
  c=await context('weather',c)
  assert.equal(c.controls.length,50)
  const start=await p.evaluate(()=>hub().events.length)
  const launch=await ask(c,/App openen · Agenda/)
  assert.equal(launch.controlId,'nav_calendar')
  const result=await outcome(launch,'applied')
  const freshCalendar=await context('calendar',c)
  assert.equal(result.nextPageId,freshCalendar.pageId)
  assert.equal(freshCalendar.approval,'all')
  assert.equal(freshCalendar.screenOnly,true)
  assert.equal(await p.evaluate(n=>hub().events.slice(n).some(e=>e.type==='onespace:context'&&!e.context),start),false)
  const day=await ask(freshCalendar,/Day view/)
  await applied(freshCalendar,day)
  assert.equal(await p.evaluate(()=>window.days),1)
  await outcome(await ask(c),'stale')
  await go('weather')
  c=await context('weather',c)
  await p.evaluate(()=>{window.holdRoute=true})
  const interrupted=await ask(c,/App openen · Agenda/)
  await p.waitForTimeout(100)
  await go('notes')
  await outcome(interrupted,'stale')
  await context('notes',c)
  await p.evaluate(()=>{delete window.launcher;document.querySelector('#wp-rail').remove()})
  await go('weather')
  c=await context('weather',c)
  assert.equal(c.approval,'all')
  console.log('✓ A permitted launch continues with the new controls. An unrelated switch interrupts it.')

  await openDetails()
  await advanced.click()
  await apps.click()
  c=await context('weather',c)
  assert.equal(c.approval,'always')
  assert.equal(c.screenOnly,undefined)
  assert.equal(await radio('always').isChecked(),true)
  await closeDetails()
  const review=await ask(c)
  await approve.waitFor()
  await deny.click()
  await outcome(review,'denied')
  console.log('✓ Confirmed full access, screen-only across '+Object.keys(clients).length+' apps, separate consent for connected apps')

  // Read-only and partial selections never include hidden controls or a
  // page id that could allow the previous data source to be reused.
  await openDetails()
  const old=c
  await choose('read')
  c=await context('weather',c)
  assert.equal(c.controls,undefined)
  assert.equal(c.pageId,undefined)
  assert.equal(c.approval,undefined)
  await closeDetails()
  await outcome(await ask(old),'stale')
  await go('home')
  c=await context('home')
  assert.equal(c.controls,undefined)
  assert.equal(c.sections.length,2)
  await openDetails()
  assert.equal(await radio('read').isChecked(),true)
  await choose('always')
  await p.waitForFunction(()=>!!lastContext()?.context?.pageId)
  c=await context('home')
  await scope.locator('summary').first().click()
  await box.locator('.wp-share-group input').last().uncheck()
  const partial=await context('home',c)
  assert.equal(partial.controls,undefined)
  assert.equal(partial.pageId,undefined)
  assert.equal(partial.sections.length,1)
  assert.doesNotMatch(JSON.stringify(partial),/Beta.pdf/)
  await box.locator('.wp-share-group input').last().evaluate(el=>el.click())
  assert.equal(await box.locator('.wp-share-group input').last().isChecked(),false)
  await go('weather')
  c=await context('weather')
  assert.equal(c.approval,'always')
  await go('home')
  assert.deepEqual(await context('home'),partial)
  await openDetails()
  assert.equal(await scope.evaluate(el=>el.open),false)
  await p.keyboard.press('Escape')
  await hidden(detail)
  assert.ok(await box.isVisible())
  await openDetails()
  await advanced.click()
  await follow.uncheck()
  await go('weather')
  await stopped()
  console.log('✓ Read-only, partial selections, per-app privacy and explicit stop at app switch')

  // A real private-chat withdrawal while between apps retires all pending
  // permissions. The same iframe can start again only with fresh consent.
  await share.click()
  await choose('all')
  await allow.click()
  await hidden(detail)
  c=await context('weather')
  assert.equal(c.approval,'all')
  const fresh=await ask(c)
  c=await applied(c,fresh)
  await p.evaluate(()=>window.panel.suspend())
  await p.waitForFunction(()=>lastContext()?.suspended===true)
  assert.equal(await latest(),null)
  await post({type:'bee-flow:context-remove'})
  await stopped()
  await go('weather')
  await share.click()
  assert.equal(await radio('always').isChecked(),true)
  assert.equal(await follow.isChecked(),true)
  await attach.click()
  await hidden(detail)
  const current=await context('weather',c)
  const again=await ask(current)
  await approve.waitFor()
  await deny.click()
  await outcome(again,'denied')
  await post({type:'bee-flow:ready',capabilities:capabilities.filter(name=>name!=='page-flow-v1')})
  await stopped()
  await share.click()
  await box.locator('.wp-share-mode').waitFor()
  assert.equal(await box.locator('.wp-share-options').isVisible(),false)
  assert.deepEqual(await box.locator('.wp-share-mode option').evaluateAll(options=>options.map(option=>option.value)),['always','safe','read'])
  assert.equal(await p.evaluate(()=>localStorage.length+sessionStorage.length),0)
  assert.deepEqual(unexpected,[])
  console.log('✓ '+engine+' · Session withdrawal during navigation, scope reset and legacy Hub compatibility')
}finally{await browser.close()}
