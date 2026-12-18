// SPDX-License-Identifier: AGPL-3.0-or-later
// Run with node tests/bee-documents.mjs, optionally BROWSER=firefox or webkit.
// The host, both file adapters and the panel are real. All frames are local
// fixtures. Only the Files callback and the receiving chat are simulated.
// The binary sentinels exercise transport, not OOXML validation (office-file.php).
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {chromium,firefox,webkit} from 'playwright'

const root=fileURLToPath(new URL('../',import.meta.url))
const [bundle]=await build({configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},
  build:{write:false,lib:{entry:'src/assistant/bee.js',name:'DocumentFixture',formats:['iife']}}})
const engine=process.env.BROWSER||'chromium'
const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const origin='https://cloud.invalid',renderer='https://office.invalid'
const app='/apps/app_api/embedded/bee_flow/main',chat='/apps/app_api/proxy/bee_flow/index.html'
const id='app_api_bee_flow_main'
const state={user:'fixture',panel:{id,provider:'onespace_beeflow'},links:{[id]:app},apps:[{id,app:'app_api',href:app}]}
const capabilities=['draft-v1','page-context-v1','page-tools-v1','page-screen-v1','page-flow-v1','document-v1']
const etag='"'+'a'.repeat(64)+'"'
const original=[80,75,3,4,...Array.from({length:256},(_,i)=>i)]
const edited=[80,75,3,4,...original.slice(4).reverse(),0,255]
const css=readFileSync(root+'onespace_beeflow/css/integrations.css','utf8')
const home='<!doctype html><style>'+css+`
  body{--wp-font:sans-serif;--wp-paper:white;--wp-ink:#111;--wp-line:#888;--wp-base:#1859ba;--wp-rail-width:0px;--wp-shell-offset:48px;--wp-bottom:0px}
  #content,#viewer{width:720px;height:540px}.wp-assistant-logo{width:20px}
</style><body class="wp-shell wp-modern" id="body-user" data-wp-app="files"><header id="header"><div class="header-end"></div></header>
<main id="content"><section id="viewer"><strong class="file-title">Rapport.docx</strong></section></main>`
const outer=`<!doctype html><body class="wp-pane" data-wp-app="app_api">
<script>window._nc_initial_state=new Map([['#initial-state-onespace-navigation',${JSON.stringify(state)}]])</script>
<div id="content"><iframe src="${chat}"></iframe></div>`
const hub=`<!doctype html><body><main>Offline</main><script>
  window.events=[]
  window.reply=data=>window.postMessage.call(top,{version:1,...data},location.origin)
  addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==top)return
    events.push(e.data)
    if(e.data.type==='onespace:hello')reply({type:'bee-flow:ready',capabilities:${JSON.stringify(capabilities)}})
    if(e.data.type==='onespace:context')reply({type:'bee-flow:context-result',id:e.data.id,status:e.data.context?'accepted':'cleared'})
  })
  history.replaceState({},'','/app/d/012abcde')
</script>`
function office(ext){
  const [type,editor]={docx:['word','documenteditor'],xlsx:['cell','spreadsheeteditor'],pptx:['slide','presentationeditor']}[ext]
  return `<!doctype html><body><div id="app"><iframe width="660" height="470" src="${renderer}/web-apps/apps/${editor}/main/index.html"></iframe></div>
    <script src="${renderer}/web-apps/apps/api/documents/api.js"></script>
    <script>window.OCA={Eurooffice:{AppName:'eurooffice',inframe:true,fileId:45,filePath:'/private/Rapport.${ext}',
      documentType:'${type}',currentWindow:parent,currentUser:{uid:'fixture'},docEditor:{}}}</script>`
}

const browser=await ({chromium,firefox,webkit})[engine].launch({executablePath:process.env[engine.toUpperCase()+'_PATH']||(engine==='chromium'&&existsSync(local)?local:undefined)})
async function run(){
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:840}})
  p.setDefaultTimeout(7500)
  const errors=[]
  p.on('pageerror',err=>errors.push(err.message))
  const pages=new Map([['/apps/files/files/45',home],[app,outer],[chat,hub]])
  await p.route('**/*',route=>{
    const url=new URL(route.request().url())
    const html=body=>route.fulfill({contentType:'text/html',body})
    if(url.origin===origin&&route.request().method()==='GET'){
      if(pages.has(url.pathname))return html(pages.get(url.pathname))
      if(url.pathname==='/apps/eurooffice/45')return html(office(url.searchParams.get('ext')))
      if(url.pathname==='/apps/app_api/proxy/bee_flow/img/app.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"/>'})
    }
    if(url.origin===renderer&&url.pathname.endsWith('/main/index.html'))return html(url.pathname.includes('spreadsheeteditor')
      ?'<!doctype html><body><div role="grid" aria-label="Sheet1"><span role="gridcell"></span></div>Sheet1</body>'
      :'<!doctype html><body>Offline</body>')
    if(url.origin===renderer&&url.pathname.endsWith('/api.js'))return route.fulfill({contentType:'text/javascript',body:''})
    errors.push(url.href)
    return route.abort()
  })
  const panel=p.locator('#wp-bee-panel')
  const launch=panel.locator('.wp-document-open'),cancel=panel.locator('.wp-document-cancel')
  const back=panel.locator('.wp-document-back'),status=panel.locator('.wp-bee-status')
  const chatFrame=p.frameLocator('#wp-bee-panel > iframe').frameLocator('#content > iframe').locator('main')
  const hidden=loc=>loc.waitFor({state:'hidden'})
  async function load(ext='docx',viewer=false,name='Rapport.'+ext,access=ext==='xlsx'?'edit':'legacy'){
    await p.goto(origin+'/apps/files/files/45')
    await p.addScriptTag({content:bundle.output[0].code})
    await p.evaluate(async({state,ext,viewer,original,etag,name,access})=>{
      window.OC={getCurrentUser:()=>({uid:state.user})}
      if(viewer)document.querySelector('.file-title').textContent=name
      else{
        const frame=document.createElement('iframe')
        frame.id='euroofficeFrame'
        frame.width=700
        frame.height=520
        frame.src='/apps/eurooffice/45?ext='+ext
        await new Promise(resolve=>{frame.onload=resolve;document.querySelector('#content').replaceChildren(frame)})
        window.office=frame.contentWindow.OCA.Eurooffice
        window.office.filePath='/private/'+name
      }
      window.calls=[]
      window.fixtureMessage=0
      window.next={}
      window.hub=()=>document.querySelector('#wp-bee-panel > iframe').contentDocument.querySelector('#content > iframe').contentWindow
      window.events=type=>hub().events.filter(msg=>msg.type==='onespace:document'+type)
      window.contexts=()=>hub().events.filter(msg=>msg.type==='onespace:context')
      addEventListener('message',e=>{if(e.data?.type==='fixture:done')window.fixtureMessage=e.data.n})
      let app='files'
      window.accessMode=access
      window.accessChecks=[]
      const documentAccess=async(id,name,signal)=>{
        accessChecks.push({id,name})
        if(accessMode==='error')throw new Error('test network error')
        if(accessMode==='deny')return
        if(accessMode==='pending')return new Promise(resolve=>{window.allow=resolve;window.accessSignal=signal})
        return accessMode==='edit'
      }
      const surface=()=>({app,label:app,key:app+'|'+location.href,doc:document,
        ...(access==='legacy'?{}:{documentAccess})})
      window.switchApp=target=>{app=target;document.body.dataset.wpApp=app;panel.change(app)}
      async function request({name,ext,fileId,etag:version},bytes,signal){
        const {wait,error,output}=window.next
        window.next={}
        const call={name,ext,fileId,version,bytes:bytes?[...new Uint8Array(bytes)]:null,aborted:signal.aborted}
        calls.push(call)
        signal.addEventListener('abort',()=>{call.aborted=true})
        // Deliberately allow an aborted request to resolve late.
        if(wait)await new Promise(resolve=>{window.finish=resolve})
        if(error)throw new Error('test network error')
        if(output)return {...output,...(output.bytes?{bytes:Uint8Array.from(output.bytes).buffer}:{})}
        return bytes?{status:201,fileId:92,name:'Kopie.'+ext}:{etag,bytes:Uint8Array.from(original).buffer}
      }
      window.panel=DocumentFixture.connectBee(state,surface,()=>{},request)
    },{state,ext,viewer,original,etag,name,access})
    await p.locator('.wp-bee-trigger').click()
    await chatFrame.waitFor()
    if(ext==='xlsx'||!viewer&&access!=='legacy'){
      await panel.locator('.wp-share-main').waitFor()
      assert.equal(await launch.isVisible(),false)
      return
    }
    await launch.waitFor()
    assert.equal(await launch.getAttribute('title'),name)
    assert.equal(await panel.locator('.wp-document').getAttribute('data-format'),ext)
    assert.match(await panel.locator('.wp-document-info').textContent(),/hele opgeslagen bestand.*verborgen inhoud.*origineel blijft intact/i)
    assert.deepEqual(await p.evaluate(()=>calls),[])
  }

  let serial=0
  const next=options=>p.evaluate(opts=>{window.next=opts},options)
  const count=()=>p.evaluate(()=>calls.length)
  const frameCount=type=>p.evaluate(type=>events(type).length,type)
  async function post(data){
    // A second postMessage on the same queue is a deterministic fence for
    // negative assertions. No network, arbitrary delays or fake event trust.
    const n=++serial
    await chatFrame.evaluate((el,{data,n})=>{
      const w=el.ownerDocument.defaultView
      if(data.bytes==='oversize')data.bytes=new w.ArrayBuffer(14*1024*1024+1)
      else if(data.bytes)data.bytes=w.Uint8Array.from(data.bytes).buffer
      w.reply(data)
      w.reply({type:'fixture:done',n})
    },{data,n})
    await p.waitForFunction(n=>window.fixtureMessage===n,n)
  }
  async function offer(ext='docx',name='Rapport.'+ext){
    const before=await frameCount('')
    await launch.click()
    await p.waitForFunction(n=>events('').length===n+1,before)
    const msg=await p.evaluate(()=>{
      const body=events('').at(-1)
      if(!(body.bytes instanceof hub().ArrayBuffer))throw Error('expected ArrayBuffer')
      return {...body,bytes:[...new Uint8Array(body.bytes)]}
    })
    assert.match(msg.id,/^[a-f0-9]{32}$/)
    assert.deepEqual(msg,{type:'onespace:document',version:1,id:msg.id,name,bytes:original})
    return msg.id
  }
  const result=(id,status='accepted')=>({type:'bee-flow:document-result',id,status})
  const save=(id,change={})=>({type:'bee-flow:document-save',id,requestId:(++serial).toString(16).padStart(32,'0'),bytes:edited,...change})
  async function accept(id){
    await post(result(id))
    await back.waitFor()
    assert.equal(await launch.isVisible(),false)
    assert.equal(await p.evaluate(()=>document.body.classList.contains('wp-assistant-cover')),true)
  }
  async function saved({id,requestId},status,name){
    await p.waitForFunction(r=>events('-saved').some(msg=>msg.requestId===r),requestId)
    const found=await p.evaluate(r=>events('-saved').filter(msg=>msg.requestId===r),requestId)
    assert.deepEqual(found,[{type:'onespace:document-saved',version:1,id,requestId,status,...(name?{name}:{})}])
  }
  async function returned(){
    await launch.waitFor()
    assert.equal(await back.isVisible(),false)
    assert.equal(await p.evaluate(()=>document.body.classList.contains('wp-assistant-docked')&&!document.body.classList.contains('wp-assistant-cover')),true)
  }

  // Page permissions never let a tool attach a whole file. In read-only
  // mode the page carries no actions at all. The separate file button still
  // belongs to the user, including after enabling full access to the screen.
  const share=panel.locator('.wp-share-main'),screen=panel.locator('.wp-share-screen')
  const parts=panel.locator('.wp-document-parts-toggle')
  const action=(context,controlId)=>({type:'bee-flow:page-action',id:'action'+(++serial),
    pageId:context.pageId||'no-page',controlId,kind:'activate',requiresApproval:false})
  const outcome=(request,status)=>p.waitForFunction(([id,status])=>hub().events.some(e=>
    e.type==='onespace:page-action-result'&&e.id===id&&e.status===status),[request.id,status])
  async function blocked(){
    assert.equal(await launch.isVisible(),true)
    assert.equal(await launch.isDisabled(),true)
    assert.equal(await parts.isDisabled(),true)
    await launch.evaluate(el=>el.click())
    assert.equal(await count(),0)
    assert.equal(await frameCount(''),0)
  }
  await p.setViewportSize({width:1280,height:720})
  const workbook=panel.locator('output[data-wp-office=excel]')
  async function attachWorkbook(access){
    await load('xlsx',false,'test.xlsx',access)
    await share.click()
    await panel.locator('.wp-share-attach:enabled').click()
  }
  // A local editor frame alone never authorises automatic selection sharing.
  for(const access of ['legacy','deny','error','pending']){
    await attachWorkbook(access)
    if(access==='pending'){
      await p.waitForFunction(()=>window.allow)
      await share.click()
      assert.equal(await p.evaluate(()=>accessSignal.aborted),true)
      await p.evaluate(()=>allow(true))
    }else if(access==='legacy'){
      await p.waitForFunction(()=>contexts().some(msg=>msg.context))
      await share.click()
    }
    await p.waitForFunction(()=>contexts().at(-1)?.context===null)
    await hidden(workbook)
    assert.equal(await p.evaluate(()=>contexts().some(msg=>msg.context?.sections.some(s=>s.label==='Excel-selectie'))),false)
    assert.equal(await count(),0)
  }
  // Read-only is a positive grant. Revoke it without touching the editor.
  await load('xlsx',false,'test.xlsx','read')
  await p.evaluate(()=>{
    const timer=window.setTimeout
    window.setTimeout=(fn,ms,...args)=>{
      if(ms===15000)window.recheck=fn
      return timer(fn,ms,...args)
    }
  })
  await share.click()
  await panel.locator('.wp-share-attach:enabled').click()
  await workbook.waitFor()
  assert.deepEqual(await p.evaluate(()=>accessChecks),[{id:'45',name:'test.xlsx'}])
  await p.evaluate(()=>{window.accessMode='edit';return window.recheck()})
  await p.evaluate(()=>{window.accessMode='read';return window.recheck()})
  assert.equal(await workbook.isVisible(),true)
  await p.evaluate(()=>{window.accessMode='deny';return window.recheck()})
  await hidden(workbook)
  await p.waitForFunction(()=>contexts().at(-1)?.context===null)
  assert.equal(await p.evaluate(()=>accessChecks.length),4)
  // A workbook stays in the same chat even if the Excel plug-in is missing.
  // No fallback to a private attachment, Smart Picker or clipboard proposal.
  await attachWorkbook('edit')
  await workbook.waitFor()
  await p.waitForFunction(()=>contexts().at(-1)?.context?.sections.some(s=>s.label==='Excel-selectie'))
  const excel=await p.evaluate(()=>contexts().at(-1).context)
  assert.equal(excel.title,'test.xlsx')
  assert.deepEqual(excel.controls,[])
  assert.doesNotMatch(JSON.stringify(excel),/Bewerken in Bee Flow|Edit in Bee Flow|Smart Picker|privéchat/i)
  assert.equal(await panel.locator('.wp-document-open:visible,.wp-fragment-load:visible,#wp-bee-office button').count(),0)
  assert.equal(await count(),0)
  assert.equal(await frameCount(''),0)
  await share.click()
  await hidden(workbook)
  assert.deepEqual(errors,[])
  if(process.argv.includes('--excel-only'))return

  for(const [ext,adapter] of [['docx','word'],['pptx','powerpoint']]){
    const output=panel.locator('output[data-wp-office='+adapter+']')
    for(const mode of ['read','deny']){
      const name='test.'+ext
      await load(ext,false,name,mode)
      await share.click()
      await panel.locator('.wp-share-attach:enabled').click()
      if(mode==='read'){
        await output.waitFor()
        await share.click()
      }
      await p.waitForFunction(()=>contexts().at(-1)?.context===null)
      await hidden(output)
      assert.deepEqual(await p.evaluate(()=>accessChecks),[{id:'45',name}])
      assert.equal(await count(),0)
    }
  }

  for(const mode of ['all','always','read']){
    await load('docx',false,'test.docx')
    await share.click()
    await panel.locator('.wp-share-advanced summary').click()
    await screen.click()
    assert.equal(await screen.getAttribute('aria-pressed'),'true')
    await panel.locator('.wp-share-choice:has(input[value="'+mode+'"])').click()
    if(mode==='all'){
      await panel.locator('.wp-share-confirm').waitFor()
      await hidden(launch)
      await panel.locator('.wp-share-allow-all').click()
    }else{
      await panel.locator('.wp-share-attach').click()
    }
    assert.equal(await panel.locator('.wp-share-options input[value="'+mode+'"]').isChecked(),true)
    await hidden(panel.locator('.wp-share-detail'))
    await panel.locator('.wp-sharing').waitFor()
    const c=await p.evaluate(()=>contexts().at(-1).context)
    assert.equal(c.title,'test.docx')
    if(mode==='read'){
      assert.equal(c.pageId,undefined)
      assert.equal(c.controls,undefined)
    }else{
      assert.equal(c.approval,mode)
      assert.equal(c.screenOnly,true)
    }
    await launch.waitFor()
    // Playwright's click would scroll an offscreen command into view.
    // Check that the user can actually see it before any such interaction.
    assert.equal(await launch.evaluate(el=>{
      const box=el.getBoundingClientRect()
      return box.top>=0&&box.bottom<=innerHeight&&box.left>=0&&box.right<=innerWidth&&
        el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
    }),true,mode+' file button is already visible')
    assert.match(await launch.textContent(),/Bewerken in Bee Flow/)
    assert.match(await launch.textContent(),/test\.docx/)
    assert.match(await launch.textContent(),/Stopt delen.*privéchat/i)
    assert.match(JSON.stringify(c.sections),/Bewerken in Bee Flow/)
    assert.equal(await launch.getAttribute('aria-describedby'),'wp-document-info')
    assert.equal(await panel.locator('#wp-document-info').isVisible(),true)
    await launch.evaluate(el=>el.click())
    const fake=action(c,'wp-document-open')
    await post(fake)
    await outcome(fake,'stale')
    if(mode!=='read'){
      await parts.click()
      await p.waitForFunction(()=>contexts().at(-1).context?.controls?.some(c=>c.label==='Selectie uit Office delen'))
      const active=await p.evaluate(()=>contexts().at(-1).context)
      const request=action(active,active.controls.find(c=>c.label==='Selectie uit Office delen').id)
      await post(request)
      await blocked()
      if(mode==='all'){
        await panel.locator('[data-wp-office=cancel]').waitFor()
        await post({type:'bee-flow:page-cancel',id:request.id,pageId:request.pageId})
        await outcome(request,'stale')
      }else{
        await panel.locator('.wp-approval-deny').click()
        await outcome(request,'denied')
      }
    }
    const shared=await p.evaluate(()=>contexts().map(e=>e.context).filter(Boolean))
    for(const context of shared){
      assert.doesNotMatch(JSON.stringify(context),/Sheet1|\/private\/|"bytes"|"etag"|"fileId"/i)
      assert.doesNotMatch(JSON.stringify(context.controls||[]),/Bewerken in Bee Flow|wp-document|hele bestand/i)
    }
    assert.equal(await frameCount(''),0)
    assert.equal(await count(),0)
    assert.equal(await launch.isEnabled(),true,mode+' file button enabled after screen action')
    const transfer=await offer('docx','test.docx')
    assert.equal(await count(),1)
    assert.equal(await p.evaluate(()=>{
      const all=hub().events
      const events=all.slice(0,all.findIndex(e=>e.type==='onespace:document'))
      const last=events.filter(e=>e.type==='onespace:context').at(-1)
      return last?.context===null&&!last.suspended
    }),true,'clear page access before sending the file')
    await accept(transfer)
    const previous=shared.find(ctx=>ctx.controls?.length)||c
    const stale=action(previous,previous.controls?.[0]?.id||'wp-document-open')
    await post(stale)
    await outcome(stale,'stale')
    assert.equal(await back.isVisible(),true)
    await back.click()
    await returned()
    assert.equal(await share.getAttribute('aria-expanded'),'false')
    assert.doesNotMatch(await launch.textContent(),/Stopt delen/i)
    assert.equal(await p.evaluate(()=>contexts().at(-1).context),null)
    assert.equal(await frameCount(''),1)
    assert.equal(await count(),1)
  }
  await p.setViewportSize({width:1366,height:840})

  for(const ext of ['docx','pptx']){
    await load(ext,ext==='docx')
    await launch.evaluate(el=>el.click())
    assert.equal(await count(),0)
    const id=await offer(ext)
    await post({...result(id),version:2})
    await post({...result(id),path:'/private/'})
    await post(result('0'.repeat(32)))
    await post(save(id))
    await p.evaluate(data=>window.postMessage({version:1,...data},location.origin),result(id))
    await post(result('foreign'))
    assert.equal(await back.isVisible(),false)
    assert.equal(await count(),1)
    await accept(id)
    assert.equal(await panel.locator('.wp-document-toolbar strong').textContent(),'Rapport.'+ext)
    const request=save(id)
    await p.evaluate(data=>window.postMessage({...data,version:1,bytes:Uint8Array.from(data.bytes).buffer},location.origin),request)
    await post(save(id,{name:'Overwrite.'+ext}))
    await post(save(id,{fileId:'45'}))
    await post(save(id,{requestId:'invalid'}))
    await post(save('0'.repeat(32)))
    assert.equal(await count(),1)
    await post(request)
    await saved(request,'saved','Kopie.'+ext)
    await post(request)
    await post(result(id,'busy'))
    assert.equal(await frameCount('-saved'),1)
    assert.match(await status.textContent(),/Kopie\./)
    const file={ext,name:'Rapport.'+ext,fileId:'45',aborted:false}
    assert.deepEqual(await p.evaluate(()=>calls.map(c=>({...c,version:c.version??null}))),[
      {...file,bytes:null,version:null},{...file,bytes:edited,version:etag},
    ])
    await back.evaluate(el=>el.click())
    assert.equal(await back.isVisible(),true)
    await back.click()
    await returned()
    await p.waitForFunction(()=>events('-close').length===1)
    assert.deepEqual(await p.evaluate(()=>events('-close')[0]),{type:'onespace:document-close',version:1,id})
    assert.equal(await p.evaluate(()=>calls.every(c=>c.aborted)),true)
    await post(save(id))
    assert.equal(await count(),2)
    const newer=await offer(ext)
    assert.notEqual(newer,id)
    await accept(newer)
    await post(save(id))
    await post({type:'bee-flow:document-close',id})
    assert.equal(await count(),3)
    assert.equal(await back.isVisible(),true)
    await post({type:'bee-flow:document-close',id:newer})
    await returned()
    assert.equal(await frameCount('-close'),1)
  }

  await load()
  await post({type:'bee-flow:ready',capabilities:capabilities.filter(c=>c!=='document-v1')})
  await hidden(launch)
  await post({type:'bee-flow:ready',capabilities})
  await launch.waitFor()
  for(const name of ['Rapport.docm','Rapport.pdf','Rapport.odt','.verborgen.docx']){
    await p.evaluate(name=>{office.filePath='/private/'+name;panel.change('files')},name)
    await hidden(launch)
  }
  await p.evaluate(()=>{office.filePath='/private/Rapport.docx';panel.change('files')})
  await launch.waitFor()
  await launch.evaluate(el=>{
    const cover=document.createElement('div')
    cover.id='overlay'
    cover.style.cssText='position:fixed;inset:0;z-index:20000'
    document.body.append(cover)
    el.focus()
  })
  await p.keyboard.press('Enter')
  await p.evaluate(()=>document.querySelector('#overlay').remove())
  assert.equal(await count(),0)
  await next({wait:true})
  await launch.click()
  await cancel.waitFor()
  assert.equal(await launch.isDisabled(),true)
  await cancel.click()
  assert.equal(await p.evaluate(()=>calls[0].aborted),true)
  await p.evaluate(()=>finish())
  await returned()
  assert.equal(await frameCount(''),0)
  for(const [options,pattern] of [
    [{error:true},/niet worden geopend/],
    [{output:{status:413}},/14 MB/],
    [{output:{status:403}},/downloaden/],
    [{output:{etag:'wrong',bytes:original}},/niet worden geopend/],
    [{output:{etag,bytes:edited.slice(8)}},/niet worden geopend/],
  ]){
    await next(options)
    await launch.click()
    await returned()
    assert.match(await status.textContent(),pattern)
    assert.equal(await frameCount(''),0)
  }
  await next({wait:true})
  await launch.click()
  await p.evaluate(()=>{office.filePath='/changed/Anders.docx';finish()})
  await returned()
  assert.equal(await frameCount(''),0)
  assert.equal(await launch.getAttribute('title'),'Anders.docx')
  await p.evaluate(()=>{office.filePath='/private/Rapport.docx';panel.change('files')})
  await p.waitForFunction(()=>document.querySelector('.wp-document-open').title==='Rapport.docx')
  const busy=await offer()
  await post(result(busy,'busy'))
  await returned()
  assert.match(await status.textContent(),/huidige chat of concept/)
  await post(result(busy))
  assert.equal(await back.isVisible(),false)
  const cancelled=await offer()
  await cancel.click()
  await returned()
  await post(result(cancelled))
  await post(save(cancelled))
  assert.equal(await back.isVisible(),false)
  assert.equal(await p.evaluate(()=>calls.at(-1).aborted),true)
  assert.equal(await p.evaluate(id=>events('-close').some(e=>e.id===id),cancelled),true)

  const current=await offer()
  await accept(current)
  const before=await count()
  for(const bytes of [[80,75,3,4],edited.slice(10),'oversize']){
    const request=save(current,{bytes})
    await post(request)
    await saved(request,'failed')
  }
  assert.equal(await count(),before)
  for(const [options,pattern] of [
    [{error:true},/Controleer eerst/],
    [{output:{status:409}},/gewijzigd of verplaatst/],
    [{output:{status:422}},/formaat/],
    [{output:{status:423}},/nu opgeslagen/],
    [{output:{status:507}},/onvoldoende ruimte/],
    ...[['Rapport.docx',92],['Kopie.docx',45],['../Kopie.docx',92],['Kopie.xlsx',92]].map(([name,fileId])=>
      [{output:{status:201,name,fileId}},/Controleer eerst/]),
  ]){
    await next(options)
    const request=save(current)
    await post(request)
    await saved(request,'failed')
    assert.match(await status.textContent(),pattern)
    assert.equal(await back.isVisible(),true)
  }
  await next({wait:true})
  const pending=save(current),overlap=save(current)
  await post(pending)
  const inFlight=await count()
  await post(pending)
  await post(overlap)
  await saved(overlap,'failed')
  assert.equal(await count(),inFlight)
  const replies=await frameCount('-saved')
  await back.click()
  await returned()
  assert.equal(await p.evaluate(()=>calls.at(-1).aborted),true)
  await p.evaluate(()=>finish())
  await post(pending)
  assert.equal(await frameCount('-saved'),replies)

  const switched=await offer()
  await accept(switched)
  const prior=await count()
  await p.evaluate(()=>switchApp('calendar'))
  await hidden(back)
  await hidden(launch)
  await post(save(switched))
  assert.equal(await count(),prior)
  await p.evaluate(()=>switchApp('files'))
  await returned()

  const late=await offer()
  await accept(late)
  await next({wait:true})
  const lateSave=save(late)
  await post(lateSave)
  await p.evaluate(()=>{office.fileId=46;finish()})
  await saved(lateSave,'stale')
  await hidden(back)

  // A replaced office file or a reused viewer at a different Files URL
  // must never become the destination of a previous editing session.
  for(const viewer of [false,true]){
    await load('docx',viewer)
    const id=await offer()
    await accept(id)
    await p.evaluate(viewer=>{
      if(viewer)history.replaceState({},'','/apps/files/files/46')
      else office.fileId=46
    },viewer)
    const request=save(id)
    await post(request)
    await saved(request,'stale')
    await hidden(back)
    assert.equal(await count(),1)
  }

  await load()
  await p.clock.install()
  const expired=await offer()
  await p.clock.fastForward(31000)
  await returned()
  await post(result(expired))
  await post(save(expired))
  assert.equal(await count(),1)
  assert.deepEqual(errors,[])
  console.log(engine+': inline workbook and file transfer checks passed')
}
try{
  await run()
}finally{
  await browser.close()
}
