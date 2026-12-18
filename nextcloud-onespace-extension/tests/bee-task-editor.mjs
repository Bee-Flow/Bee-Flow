// SPDX-License-Identifier: AGPL-3.0-or-later
// Real Vue editors and two separately compiled bundles. CalDAV is entirely
// in memory; no installation, credentials, connector or network is required.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chromium,firefox,webkit} from 'playwright'
import {build} from 'vite'
import {workspace} from './host.mjs'
import vue from '@vitejs/plugin-vue'

const root=fileURLToPath(new URL('../',import.meta.url))
async function bundle(entry,name){
  const [result]=await build({root:entry==='src/home.js'?workspace:root,configFile:false,plugins:[vue()],logLevel:'error',
    define:{'process.env.NODE_ENV':JSON.stringify('production')},
    build:{write:false,lib:{entry,name,formats:['iife']}}})
  return result.output[0].code
}
const [app,host]=await Promise.all([bundle('src/home.js','OneSpace'),bundle('src/assistant/bee-task-editor.js','editorApi')])
const css=['tasks','shell'].map(file=>readFileSync(workspace+'/onespace/css/'+file+'.css','utf8')).join('\n')+
  readFileSync(root+'onespace_beeflow/css/integrations.css','utf8')
const english=Object.assign({},...Object.values(JSON.parse(readFileSync(workspace+'/onespace/translations/en.json','utf8'))))
const labels=JSON.parse(readFileSync(root+'onespace_beeflow/translations/en.json','utf8'))
const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const engine=process.env.BROWSER||'chromium'
const type={chromium,firefox,webkit}[engine]
const browser=await type.launch({executablePath:process.env[engine.toUpperCase()+'_PATH']||(engine==='chromium'&&existsSync(local)?local:undefined)})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1630,height:1200}})
  const errors=[],unwanted=[]
  page.setDefaultTimeout(5000)
  page.on('pageerror',e=>errors.push(e.message))
  const url='https://onespace.invalid/apps/onespace/'
  await page.route('**/*',route=>{
    const req=route.request()
    if(req.url()==='https://onespace.invalid/apps/app_api/proxy/bee_flow/img/app.svg'&&req.resourceType()==='image')
      return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"/>'})
    if(req.url()!==url||!req.isNavigationRequest()){
      unwanted.push(req.url())
      return route.abort()
    }
    return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="nl" data-locale="nl_NL"><head data-requesttoken="test"><style>'+css+
      'html,body,#wp-workspace{height:100%;margin:0;--wp-font:sans-serif;--header-height:0px;--wp-shell-offset:0px;--wp-bottom:0px;--wp-paper:white}body.wp-assistant-docked #wp-workspace{margin-right:var(--wp-dock)}'+
      '</style></head><body class="wp-shell wp-assistant-docked"><div id="wp-workspace"></div><aside id="wp-bee-panel" data-wp-assistant-panel><button>Approve</button></aside></body></html>'})
  })
  await page.goto(url)
  async function mount(target,{connector=true,messages=null}={}){
    await target.evaluate(({connector,messages,labels})=>{
      if(window.top!==window){
        document.body.classList.remove('wp-assistant-docked')
        document.querySelector('#wp-bee-panel').remove()
      }
      window.OC={config:{modRewriteWorking:true}}
      window._oc_webroot=''
      const id='app_api_bee_flow_main',href='/apps/app_api/embedded/bee_flow/main'
      window._nc_initial_state=new Map([
        ['#initial-state-onespace-home',{user:'fixture',name:'Fixture',creators:[]}],
        ['#initial-state-onespace-navigation',{user:'fixture',enabled:true,panel:connector?{
          provider:'onespace_beeflow',id,alias:'bee-flow',name:'Bee Flow',script:'/apps/onespace_beeflow/js/assistant.js?v=1.0.0',
          icon:'/apps/app_api/proxy/bee_flow/img/app.svg',actions:{task:'Taak uitwerken met Bee Flow'}}:null,apps:[{id,app:'app_api',href}],links:{files:'/apps/files/',[id]:href}}],
        ['#initial-state-onespace_beeflow-i18n',messages?{language:'en',messages:labels}:{}],
        ['#initial-state-onespace-i18n',messages?{language:'en',messages}:{}],
      ])
      window.oneSpaceView={app:'tasks',path:''}
      window.confirm=()=>true
      const mock=window.mock={writes:[],lists:{first:{},second:{},locked:{}},nextVersion:0}
      const path='/remote.php/dav/calendars/fixture/'
      const xml=content=>new Response('<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'+content+'</d:multistatus>',{status:207})
      const row=(href,prop)=>'<d:response><d:href>'+href+'</d:href><d:propstat><d:prop>'+prop+'</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'
      function seed(list,name,title,...fields){
        mock.lists[list][path+list+'/'+name+'.ics']={etag:'"'+name+'-v1"',body:[
          'BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VTODO','UID:'+name,'SUMMARY:'+title,...fields,'END:VTODO','END:VCALENDAR','',
        ].join('\r\n')}
      }
      seed('second','a','Briefing','DESCRIPTION:Private notes','CATEGORIES:Agenda','X-TEST:Keep')
      seed('second','b','Workshop','DUE:20271120T140000Z')
      seed('second','c','Invitation','ATTENDEE:mailto:user@example.invalid')
      seed('second','d','Recurrence','RRULE:FREQ=WEEKLY')
      seed('second','e','Private user@example.invalid','CATEGORIES:token-private')
      seed('locked','z','Archive')
      window.fetch=async (input,params={})=>{
        const url=new URL(input,location.href)
        const method=params.method||'GET'
        if(url.pathname.endsWith('/items/recent'))return new Response('{"items":[]}')
        if(url.searchParams.get('assigned')==='1')return new Response(JSON.stringify({boards:[{
          id:'board',title:'Board',role:'editor',labels:[],lists:[{id:'todo'}],cards:[{id:'p',title:'Planner item',
            type:'task',list:'todo',status:'todo',priority:'normal',labels:[],assignees:['fixture']}],
        }]}))
        if(method==='PROPFIND')return xml(Object.keys(mock.lists).map(list=>row(path+list+'/',
          '<d:displayname>'+list+'</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>'+
          '<d:current-user-privilege-set><d:privilege>'+(list==='locked'?'<d:read/>':'<d:all/>')+'</d:privilege></d:current-user-privilege-set>')).join(''))
        const list=Object.keys(mock.lists).find(key=>url.pathname.startsWith(path+key+'/'))
        if(method==='REPORT'&&list){
          if(mock.noRead)return new Response(null,{status:500})
          return xml(Object.entries(mock.lists[list]).map(([href,data])=>row(href,
            '<d:getetag>'+data.etag+'</d:getetag><c:calendar-data><![CDATA['+data.body+']]></c:calendar-data>')).join(''))
        }
        if(method==='PUT'&&list&&list!=='locked'){
          const {body,headers}=params
          const old=mock.lists[list][url.pathname]
          if(mock.denied||!(old?headers['If-Match']===old.etag:headers['If-None-Match']==='*'))return new Response(null,{status:412})
          if(mock.hold)await new Promise(resolve=>{mock.resume=resolve})
          mock.writes.push({list,body,match:headers['If-Match']})
          mock.lists[list][url.pathname]={etag:'"updated-'+(++mock.nextVersion)+'"',body}
          return new Response(null,{status:204})
        }
        throw Error('Unexpected mocked request '+method+' '+url.pathname)
      }
    },{connector,messages,labels})
    await target.addScriptTag({content:app})
    await target.locator('.wt-open').first().waitFor()
    await target.waitForFunction(()=>!document.querySelector('.wt-spin'))
  }
  await mount(page)
  await page.addScriptTag({content:host})
  await page.evaluate(()=>{
    const owner=window.owner={app:'tasks',doc:document,flow:true}
    window.dialog=()=>owner.doc.querySelector('.wt-editor[open]')
    window.view=()=>editorApi.taskEditorPage(owner,dialog())
    window.choices=()=>{
      const list=[]
      editorApi.taskEditorActions(owner,{root:dialog(),visible:el=>!!el.closest('.wt-editor[open]'),
        add:(element,label,opts)=>list.push({element,label,...opts})})
      return list
    }
    window.action=key=>choices().find(c=>c.operation==='task:'+key)
    window.run=(key,value,signal=new AbortController().signal)=>action(key)?.run(value,signal)??false
    window.quick=(title,request)=>owner.doc.querySelector('button.wt-new-task').onespaceAction(title,request)
    window.reset=()=>editorApi.clearTaskEditor(owner.doc)
  })
  const info=()=>page.evaluate(()=>({page:view(),actions:choices().map(({label,operation,kind,mutation})=>({label,operation,kind,mutation}))}))
  const run=(key,value)=>page.evaluate(([key,value])=>run(key,value),[key,value])
  const writeCount=()=>page.evaluate(()=>mock.writes.length)
  const open=name=>page.locator('.wt-open').filter({hasText:name}).first().click()
  const close=()=>page.locator('.wt-editor header button').click()

  // Direct creation stays a single operation. Only flow mode opens the
  // canonical read-back, so a follow-up action always targets a real task.
  assert.equal(await page.evaluate(()=>quick('One step',{flow:false})),true)
  assert.equal(await page.locator('.wt-editor').count(),0)
  assert.equal(await page.evaluate(()=>{const c=new AbortController();c.abort();return quick('Canceled',{flow:true,signal:c.signal})}),false)
  assert.equal(await page.evaluate(()=>quick('Follow-up',{flow:true,signal:new AbortController().signal})),true)
  assert.equal(await writeCount(),2)
  assert.match(JSON.stringify((await info()).page),/Follow-up/)
  assert.equal(await page.locator('.wt-editor.wp-docked-editor').count(),1)
  await page.locator('#wp-bee-panel button').click()
  await close()
  await page.locator('.wt-new-task').click()
  const initial=await info()
  assert.ok(initial.page)
  assert.ok(initial.actions.every(action=>action.mutation===true))
  assert.deepEqual(initial.actions.map(a=>a.operation),['task:title','task:description','task:start','task:due','task:priorityurgent','task:priorityhigh','task:prioritylow','task:labels'])
  assert.equal(await page.evaluate(()=>{window.stale=action('description');return run('title','New draft')}),true)
  assert.equal(await page.evaluate(()=>stale.run('Cannot apply',new AbortController().signal)),false)
  assert.equal(await run('start','2027-02-29'),false)
  assert.equal(await run('start','2027-02-28'),true)
  assert.equal(await run('due','2027-02-15'),false)
  assert.equal(await run('due','2027-03-03'),true)
  assert.equal(await run('priorityhigh'),true)
  assert.equal(await run('description','Draft notes'),true)
  assert.equal(await run('labels','Draft label'),true)
  assert.equal(await run('labels','Draft label'),false)
  assert.doesNotMatch(JSON.stringify(await info()),/New draft|Draft label|Draft notes|2027-/)
  assert.equal(await writeCount(),2)
  assert.equal(await run('save'),true)
  assert.equal(await writeCount(),3)
  const created=await page.evaluate(()=>mock.writes.at(-1))
  assert.equal(created.list,'first')
  for(const entry of ['SUMMARY:New draft','DESCRIPTION:Draft notes','PRIORITY:3','CATEGORIES:Draft label','DTSTART;VALUE=DATE:20270228','DUE;VALUE=DATE:20270303'])assert.ok(created.body.includes(entry),entry)
  await close()
  // Existing content is never exposed wholesale. Only approved changed
  // fields are sent through the ordinary conditional iCalendar write.
  await open('Briefing')
  const original=JSON.stringify(await info())
  assert.match(original,/Briefing/)
  assert.match(original,/Agenda/)
  assert.doesNotMatch(original,/Private notes|X-TEST|fixture|.ics|task:save/)
  assert.equal(await run('description','Cannot overwrite'),false)
  assert.equal(await run('description:replace','Agenda points'),true)
  assert.equal(await run('priorityurgent'),true)
  assert.equal(await run('labels','Review'),true)
  assert.equal(await run('child'),false)
  assert.equal(await run('save'),false)
  assert.equal(await run('save:update'),true)
  const updated=await page.evaluate(()=>mock.writes.at(-1))
  assert.equal(updated.list,'second')
  assert.equal(updated.match,'"a-v1"')
  assert.match(updated.body,/X-TEST:Keep/)
  assert.match(updated.body,/CATEGORIES:Agenda,Review/)
  assert.match(updated.body,/DESCRIPTION:Agenda points/)
  assert.equal(await run('child'),true)
  assert.match(JSON.stringify((await info()).page),/Briefing/)
  assert.equal(await run('title','Preparation'),true)
  assert.equal(await run('save'),true)
  const child=await page.evaluate(()=>mock.writes.at(-1))
  assert.equal(child.list,'second')
  assert.match(child.body,/RELATED-TO:a/)
  await close()
  await page.setViewportSize({width:1366,height:720})
  await open('Briefing')
  assert.equal(await run('child'),false)
  await page.locator('.wt-editor .wt-fields').evaluate(el=>{el.scrollTop=el.scrollHeight})
  assert.ok((await info()).actions.some(action=>action.operation==='task:child'))
  const openChild=(await info()).actions.find(action=>action.operation.startsWith('task:open:'))
  assert.match(openChild.operation,/Preparation/)
  assert.equal(await run(openChild.operation.slice(5)),true)
  assert.match(JSON.stringify((await info()).page),/Preparation/)
  await close()
  await page.setViewportSize({width:1630,height:1200})
  await open('Workshop')
  assert.equal(await run('due','2028-04-04'),false)
  assert.equal(await run('start','2028-04-01'),false)
  assert.equal(await run('title:replace','Review meeting'),true)
  assert.equal(await run('save:update'),true)
  assert.match(await page.evaluate(()=>mock.writes.at(-1).body),/DUE:20271120T140000Z/)
  await close()
  const count=await writeCount()

  // Stale proposals, changed app, revoked sharing, real human edits and
  // pending text composition must all invalidate further automated edits.
  for(const name of ['Invitation','Recurrence','Archive']){
    await open(name)
    assert.deepEqual(await info(),{page:null,actions:[]})
    await close()
  }
  await open('Private user')
  assert.doesNotMatch(JSON.stringify(await info()),/user@|token-private/)
  await close()
  // The old dialog may still be mounted until Vue's next render tick.
  await open('Briefing')
  assert.equal(await page.evaluate(()=>{
    const control=action('title:replace')
    dialog().querySelector('header button').click()
    return control.run('Stale dialog',new AbortController().signal)
  }),false)
  await open('One step')
  await page.locator('.wt-remove').click()
  assert.deepEqual(await info(),{page:null,actions:[]})
  await close()
  await close()
  await page.locator('.wt-new-task').click()
  assert.equal(await page.evaluate(()=>{
    const c=new AbortController();c.abort()
    return run('title','Canceled',c.signal)
  }),false)
  assert.equal(await page.evaluate(async()=>{
    const title=action('title')
    owner.app='mail'
    const result=await title.run('Other app',new AbortController().signal)
    owner.app='tasks'
    return result
  }),false)
  assert.equal(await page.evaluate(()=>{
    const el=dialog().querySelector('[data-wt-field=title]')
    el.value='Unsent composition'
    const result=view()
    el.value=''
    return result
  }),null)
  assert.equal(await run('title','Pending approval'),true)
  assert.equal(await page.evaluate(()=>{
    const save=action('save')
    reset()
    return save.run(undefined,new AbortController().signal)
  }),false)
  assert.deepEqual(await info(),{page:null,actions:[]})
  assert.equal(await page.locator('.wt-editor [data-wt-field=title]').inputValue(),'Pending approval')
  await close()
  await open('Briefing')
  assert.equal(await run('prioritylow'),true)
  await page.evaluate(()=>{window.pending=action('save:update')})
  await page.locator('.wt-editor textarea').fill('Unpublished manual input')
  assert.deepEqual(await info(),{page:null,actions:[]})
  assert.equal(await page.evaluate(()=>pending.run(undefined,new AbortController().signal)),false)
  await close()
  await open('Planner item')
  assert.equal(await page.locator('.wt-editor').count(),0)
  assert.equal(await page.evaluate(()=>location.hash),'#/planner/board/kaart/p')
  assert.equal(await writeCount(),count)

  // A conditional-write conflict never opens another editor, never retries
  // the change and leaves the user's local form available for recovery.
  await open('Briefing')
  await page.evaluate(()=>{mock.denied=true})
  assert.equal(await run('title:replace','Stale task'),true)
  assert.equal(await run('save:update'),false)
  await page.locator('.wt-form-error').waitFor()
  assert.deepEqual(await info(),{page:null,actions:[]})
  assert.equal(await writeCount(),count)
  await close()
  await page.evaluate(()=>{mock.denied=false;mock.hold=true})
  await page.evaluate(()=>{
    const c=window.cancelWrite=new AbortController()
    window.held=quick('Already requested',{signal:c.signal,flow:true})
  })
  await page.waitForFunction(()=>!!mock.resume)
  assert.equal(await page.evaluate(()=>{cancelWrite.abort();mock.resume();return held}),false)
  assert.equal(await writeCount(),count+1)
  assert.equal(await page.locator('.wt-editor').count(),0)
  await page.evaluate(()=>{mock.hold=false;mock.noRead=true})
  assert.equal(await page.evaluate(()=>quick('No read-back',{flow:true})),false)
  assert.equal(await page.locator('.wt-editor').count(),0)

  // The host can own an authorized same-origin pane. A dialog inside that
  // pane stays locally modal and does not block the parent's approval button.
  async function frame(options){
    await page.evaluate(src=>{
      const stage=document.createElement('div')
      stage.id='wp-stage'
      stage.classList.add('wp-has-view')
      const child=document.createElement('iframe')
      child.dataset.wpPane='tasks'
      child.className='wp-app-pane wp-shown'
      child.style.cssText='position:fixed;inset:0 auto 0 0;width:1080px;height:100%;border:0'
      child.src=src
      stage.append(child)
      document.querySelector('#wp-stage')?.remove()
      document.body.append(stage)
    },url)
    const pane=await (await page.locator('iframe.wp-shown').elementHandle()).contentFrame()
    await pane.waitForLoadState()
    await mount(pane,options)
    await page.evaluate(()=>{owner.doc=document.querySelector('iframe').contentDocument})
    return pane
  }
  const embedded=await frame({messages:english})
  await embedded.locator('.wt-new-task').click()
  assert.equal(await embedded.locator('.wt-editor:modal').count(),1)
  assert.equal((await info()).page.title,'New task')
  assert.equal(await page.evaluate(()=>{
    const overlay=document.createElement('div')
    overlay.style.cssText='position:fixed;inset:0;z-index:2000'
    document.body.append(overlay)
    const page=view()
    overlay.remove()
    return page
  }),null)
  assert.equal(await run('title','Inside a frame'),true)
  await page.locator('#wp-bee-panel button').click()
  assert.equal(await run('save'),true)
  assert.equal(await embedded.evaluate(()=>mock.writes.length),1)
  const disabled=await frame({connector:false})
  await disabled.locator('.wt-new-task').click()
  assert.deepEqual(await info(),{page:null,actions:[]})
  assert.equal(await disabled.evaluate(()=>typeof document.querySelector('.wt-new-task').onespaceAction==='function'),false)
  // Ordinary manual editing still works when no connector has been installed.
  await disabled.locator('.wt-editor [data-wt-field=title]').fill('Manual task')
  await disabled.locator('.wt-editor button[type=submit]').click()
  await disabled.locator('.wt-editor').waitFor({state:'detached'})
  assert.equal(await disabled.evaluate(()=>mock.writes.length),1)
  assert.deepEqual(errors,[])
  assert.deepEqual(unwanted,[])
  console.log('✓ '+engine+' · Task editor controls, permissions, consent, iCalendar, follow-up, subtasks and docked or embedded dialogs')
}finally{await browser.close()}
