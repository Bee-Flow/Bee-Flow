// SPDX-License-Identifier: AGPL-3.0-or-later
// No build, account, model, web server, live stack or external requests.
// Use the actual source modules, a local shell and browser-trusted UI events.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {chromium,firefox,webkit} from 'playwright'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const lang=JSON.parse(read('onespace_beeflow/translations/en.json'))
const engine=process.env.BROWSER||'chromium'
const fallback=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const executablePath=process.env[engine.toUpperCase()+'_PATH']||(engine==='chromium'&&existsSync(fallback)?fallback:undefined)
const browser=await ({chromium,firefox,webkit})[engine].launch({executablePath})
const origin='https://onespace.invalid'
const home='/nc/index.php/apps/onespace/'
const files='/nc/index.php/apps/files/'
const css='<style>body{font:16px sans-serif}button,a,input,select{min-height:26px}a{display:inline-block}iframe{width:820px;height:220px}label,button{display:inline-block;margin:4px}</style>'
const shell=`<!doctype html><html lang="nl"><head>${css}
  <script type="importmap">{"imports":{"@nextcloud/initial-state":"/state.js"}}</script></head>
  <body id="body-user" data-wp-view="tasks" data-wp-app="onespace">
  <header id="header"><button class="wp-bee-trigger">Open Bee Flow</button></header>
  <nav id="wp-rail"><a data-app="tasks" href="#/tasks">Taken</a>
    <a data-app="files" href="${files}">Bestanden</a>
    <a data-app="spreed" href="/apps/spreed">Talk</a></nav>
  <div id="wp-stage"></div><main id="content"></main>
  <aside id="wp-bee-panel" data-wp-assistant-panel><button>Bee Flow</button><input aria-label="Opdracht"></aside>
  <button class="wp-assistant-action">Assistent</button><button data-wp-cowork>Stop</button>
  <script type="module">
    import {createRecorder} from '/src/assistant/cowork-recorder.js'
    const stage=document.querySelector('#wp-stage'),root=document.querySelector('#content')
    const names={tasks:'Taken',home:'Start',planner:'Planner',calendar:'Agenda',files:'Bestanden',mail:'Mail',spreed:'Talk',demo:'Demo'}
    const ui=window.ui={
      reads:0,steps:[],limit:[],calls:[],skips:[],app:'tasks',label:'Taken',usePane:false,
      switch(app,pane=false){
        this.app=app;this.usePane=pane;this.label=names[app]||app
        document.body.dataset.wpView=app
      },
      mount(app,html){
        stage.replaceChildren()
        root.innerHTML=html
        this.switch(app)
      },
      surface(){
        ui.reads++
        const pane=ui.usePane&&stage.querySelector('iframe.wp-shown')
        if(pane&&new URL(pane.src).origin!==location.origin)return null
        const doc=ui.usePane?pane?.contentDocument:document
        return doc&&{app:ui.app,label:ui.label,doc}
      },
      create(limit){
        this.recorder?.destroy()
        this.skips=[];this.limit=[];this.calls=[];this.steps=[]
        this.recorder=createRecorder({surface:this.surface,limit,
          onSteps(steps){ui.calls.push(steps.slice());ui.steps=steps},
          onSkip(...args){ui.skips.push(args)},
          onLimit(steps){ui.limit.push(steps)}
        })
      },
      pane(url='${files}',visible=true){
        const pane=document.createElement('iframe')
        pane.dataset.wpPane='files'
        pane.className='wp-app-pane'+(visible?' wp-shown':'')
        pane.src=url;stage.append(pane)
        return new Promise(resolve=>pane.onload=()=>resolve(true))
      }
    }
    ui.create()
    document.addEventListener('submit',e=>e.preventDefault())
    document.addEventListener('click',e=>{
      const a=e.target.closest('a')
      if(a)e.preventDefault()
      if(!a?.closest('#wp-rail'))return
      if(a.dataset.app==='files'){
        ui.switch('files',true)
        ui.pane()
      }else{
        stage.replaceChildren()
        ui.switch(a.dataset.app)
      }
    })
  </script></body></html>`
const filePage=`<!doctype html>${css}<body id="body-user" class="wp-pane" data-wp-app="files">
  <main id="content-vue" class="app-files">
    <button class="files-list__row-name-link" data-fileid="123456789">
      <span class="files-list__row-name-text"><span>Begroting</span><span>.xlsx</span></span>
      <span hidden>Unshared</span>
    </button>
    <button id="recent" type="button">Recent</button>
    <button id="focus" type="button" aria-label="Vernieuwen"><svg aria-hidden="true" width="18" height="18"></svg></button>
    <input type="search" aria-label="Zoeken">
  </main></body>`
const tasks=`<section id="wp-tasks"><header class="wt-heading"><button class="wt-new-task">Nieuwe taak</button></header>
  <div class="wt-row" data-task="/private/do-not-record">
    <button class="wt-open"><span class="wt-title"><span>Weekoverleg</span></span><span class="wt-meta">Unshared</span></button>
  </div>
  <form><label>Titel<input id="titel" data-wt-field="title"></label>
    <label>Notities<textarea data-wt-field="description" id="notes"></textarea></label>
    <label>Prioriteit<select data-wt-field="priority" id="keuze"><option>A</option><option>Unshared</option></select></label>
    <button type="submit" id="save">Opslaan</button>
  </form>
  <label><input id="toggle" type="checkbox">Afgerond</label>
  <button type="button" id="edit" aria-label="Bewerken"></button>
  <button type="button" role="tab">Archief</button>
  <input type="search" id="zoek">
  <button class="after">Volgende</button>
</section>`

try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:1040}})
  const unexpected=[],errors=[]
  page.setDefaultTimeout(5000)
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    const html=body=>route.fulfill({contentType:'text/html',body})
    const js=body=>route.fulfill({contentType:'text/javascript',body})
    if(url.origin==='https://foreign.invalid'&&url.pathname===files)return html(filePage)
    if(url.origin===origin&&route.request().method()==='GET'){
      if(url.pathname===home)return html(shell.replace('lang="nl"','lang="'+(url.search?'en':'nl')+'"'))
      if(url.pathname.startsWith(files))return html(filePage)
      if(url.pathname==='/state.js')return js('export const loadState=()=>document.documentElement.lang==="en"?{messages:'+JSON.stringify(lang)+'}:{}')
      if(/^\/src\/(?:assistant\/(?:cowork-recorder(?:-actions)?|bee-[a-z-]+)|i18n)\.js$/.test(url.pathname))
        return js(read(url.pathname.slice(1)))
    }
    unexpected.push(url.href)
    return route.abort()
  })
  const load=async (english=false)=>{
    await page.goto(origin+home+(english?'?en':''))
    await page.waitForFunction(()=>window.ui?.recorder)
  }
  const mount=(app,body)=>page.evaluate(([app,body])=>ui.mount(app,body),[app,body])
  const recorder=name=>page.evaluate(name=>ui.recorder[name](),name)
  const steps=()=>page.evaluate(()=>ui.steps)
  const skips=()=>page.evaluate(()=>ui.skips)
  const click=selector=>page.locator(selector).click()
  const fill=async (selector,value='Unshared')=>{
    const input=page.locator(selector)
    await input.fill(value)
    await input.press('Tab')
  }
  await load()
  await mount('tasks',tasks)
  await click('.wt-new-task')
  assert.deepEqual(await steps(),[])
  await recorder('start')
  await page.evaluate(()=>{
    document.querySelector('.wt-new-task').click()
    document.querySelector('#toggle').click()
    document.querySelector('#titel').dispatchEvent(new Event('change',{bubbles:true}))
  })
  await click('#wp-bee-panel button')
  await fill('#wp-bee-panel input')
  await click('[data-wp-cowork]')
  await click('.wp-assistant-action')
  await click('.wp-bee-trigger')
  assert.deepEqual(await steps(),[])
  assert.deepEqual(await skips(),[])
  await click('.wt-new-task')
  await click('.wt-new-task')
  await fill('#titel','Unshared <b>text</b> person@example.invalid')
  await fill('#notes')
  await fill('#titel','Other unshared contents')
  await page.locator('#keuze').press('ArrowDown')
  await page.locator('#keuze').press('Tab')
  await click('#save')
  await page.locator('#edit').press('Enter')
  await click('[role=tab]')
  await click('#toggle')
  await fill('#zoek')
  await click('.wt-title')
  assert.deepEqual(await steps(),[
    'Taken · Nieuwe taak','Taken · Vul ‘Titel’, ‘Notities’, ‘Prioriteit’ in','Taken · Opslaan',
    'Taken · Bewerken','Taken · Tabblad “Archief” openen','Taken · Wijzig ‘Afgerond’','Taken · Zoeken','Taken · Taak ‘Weekoverleg’ openen',
  ])
  assert.deepEqual(await skips(),[])
  const before=await steps()
  await recorder('pause')
  await click('.after')
  await fill('#titel')
  await recorder('refresh')
  assert.deepEqual(await steps(),before)
  await recorder('resume')
  await click('.after')
  await recorder('pause')
  const resume=indices=>page.evaluate(indices=>ui.recorder.resume(indices),indices)
  for(const invalid of [[-1],[0.2],[1,1],[2,1],[0,9],['1'],['Injected'],null,{}]){
    assert.equal(await resume(invalid),false)
    await click('#save')
    assert.deepEqual(await steps(),[...before,'Taken · Volgende'])
  }
  assert.equal(await resume([0,2,8]),true)
  assert.equal(await resume([]),false)
  assert.deepEqual(await steps(),[before[0],before[2],'Taken · Volgende'])
  await recorder('pause')
  assert.equal(await resume([]),true)
  assert.deepEqual(await steps(),[])
  await click('.after')
  const after=['Taken · Volgende']
  assert.deepEqual(await recorder('stop'),after)
  await recorder('resume')
  await click('#save')
  assert.deepEqual(await steps(),after)
  await page.evaluate(()=>ui.steps.push('Not a step'))
  assert.deepEqual(await recorder('stop'),after)
  console.log('OK · explicit consent, keyboard activation, grouped fields, copies, pause and stop')

  await recorder('start')
  await click('#wp-rail [data-app=files]')
  const pane=page.frameLocator('#wp-stage .wp-shown')
  await pane.locator('#recent').click()
  await pane.locator('#focus').click()
  await pane.locator('.files-list__row-name-text').click()
  const entered=['App openen · Bestanden','Bestanden · Recent','Bestanden · Vernieuwen','Bestanden · Openen · Begroting.xlsx']
  assert.deepEqual(await steps(),entered)
  await page.evaluate(()=>ui.pane('/nc/index.php/apps/files/preload',false))
  await page.frameLocator('#wp-stage iframe:not(.wp-shown)').locator('#recent').click()
  await pane.locator('#recent').evaluate(el=>el.ownerDocument.location.href='/nc/index.php/apps/files/other')
  await pane.locator('#recent').click()
  assert.deepEqual(await steps(),[...entered,'Bestanden · Recent'])
  await page.evaluate(()=>document.querySelector('#wp-stage iframe.wp-shown').remove())
  await page.evaluate(()=>document.querySelector('#wp-stage iframe').classList.add('wp-shown'))
  await pane.locator('#focus').press('Enter')
  await click('#wp-rail [data-app=tasks]')
  await click('.wt-new-task')
  assert.deepEqual(await steps(),[...entered,'Bestanden · Recent','Bestanden · Vernieuwen','App openen · Taken','Taken · Nieuwe taak'])
  assert.deepEqual(await skips(),[])
  console.log('OK · cross-app navigation, preloaded, replaced and reloaded panes')

  // Malicious captions, metadata, sensitive contexts and content must not
  // become a step. Only a single, data-free omission notice is allowed.
  await recorder('start')
  await mount('demo',`
    <button>person@example.invalid</button>
    <button>https://unshared.invalid</button>
    <button>Unshared.txt</button>
    <button>TOKEN 17820</button>
    <button>Bearer Unshared</button>
    <button>Wachtwoord wijzigen</button>
    <button>sk-123abcd</button>
    <button>4105b314-19c5-4765-aebb-711be0000000</button>
    <button>123456</button>
    <button>#private-control</button>
    <button>app_api_bee_flow</button>
    <button>Delete</button>
    <button>Submit</button>
    <button>Unshared &lt;b&gt;</button>
    <button>Unshared<span style="color:transparent">invisible</span></button>
    <button data-secret>Unshared</button>
    <button aria-label="token 1234">Unshared</button>
    <button data-no-share>Unshared</button>
    <div data-private><button>Unshared</button></div>
    <div data-sensitive><button>Unshared</button></div>
    <div class="chat"><button>Unshared</button></div>
    <div class="message-body"><button>Unshared</button></div>
    <article contenteditable><button>Unshared</button></article>
    <div class="note-content"><button>Unshared</button></div>
    <form><input type="email"><button>Unshared</button></form>
    <button title="Unshared"></button>
    <input id="f1" name="otp" aria-label="Unshared">
    <input id="f2" autocomplete="one-time-code" aria-label="Unshared" hidden>
    <input id="f3" type="email" aria-label="Unshared">
    <input id="f4" autocomplete="cc-number" aria-label="Unshared" hidden>
    <input id="f5" name="internal_id" placeholder="Unshared">
    <a href="https://elsewhere.invalid/unshared">Unshared</a>
    <a href="/nc/index.php/apps/settings/">Unshared</a>
    <a href="javascript:void(0)">Unshared</a>
    <a href="/login">Unshared</a>
    <article><a href="/nc/index.php/apps/files">Unshared</a></article>
    <article><span id="body-reference">Unshared</span></article>
    <button aria-labelledby="body-reference"></button>
    <a download href="/f/777">Unshared</a>
  `)
  for(const item of await page.locator('#content button,#content a').all())await item.click()
  for(const id of ['#f1','#f3','#f5'])await fill(id)
  assert.deepEqual(await steps(),[])
  assert.deepEqual(await skips(),[[]])
  await mount('demo','<h1>Security</h1><button>Unshared</button>')
  await click('#content button')
  await mount('demo','<button>Unshared</button><input id="pass" type="password"><label>Unshared<input id="caption"></label>')
  await click('#content button')
  await fill('#pass')
  await fill('#caption')
  await mount('demo','<button>Unshared</button>')
  for(const route of ['settings','%73ecurity','%2573ecurity','admin','tokens','personal','payment','login','drafts','chat','spreed']){
    await page.evaluate(route=>history.replaceState(null,'','#/'+route),route)
    await click('#content button')
  }
  await page.evaluate(()=>history.replaceState(null,'',location.pathname))
  for(const app of ['spreed','chat','talk','admin','settings','passman','assistant','app_api_bee_flow_main','richdocuments']){
    await mount(app,'<button>Unshared</button>')
    await click('#content button')
  }
  assert.deepEqual(await steps(),[])
  assert.deepEqual(await skips(),[[]])
  await mount('tasks',tasks)
  await page.evaluate(()=>{
    document.body.classList.add('wp-assistant-cover')
    ui.recorder.refresh()
  })
  await click('.wt-new-task')
  await page.evaluate(()=>document.body.classList.remove('wp-assistant-cover'))
  assert.deepEqual(await steps(),[])
  await click('.wt-new-task')
  assert.deepEqual(await steps(),['Taken · Nieuwe taak'])
  await mount('files','<nav><a href="/nc/index.php/apps/files/recent"><span class="app-navigation-entry__name">Recent</span></a></nav>')
  await click('#content a')
  assert.deepEqual(await steps(),['Taken · Nieuwe taak','Bestanden · Openen · Recent'])
  console.log('OK · protected fields, assistant, labels, links, app IDs, sensitive routes, one omission notice')

  await recorder('start')
  await mount('demo',`<form>
    <label>Project<input id="project" type="text"></label>
    <label for="notes">Inhoud</label><textarea id="notes"></textarea>
    <input id="phase" aria-label="Fase" type="text">
    <span id="results">Resultaten</span>
    <input aria-labelledby="results" id="results-input">
    <button class="done" type="submit">Opslaan</button>
  </form><p id="prose">Unshared</p>`)
  await page.evaluate(()=>{
    window.reads=0
    for(const node of document.querySelectorAll('#content input,#content textarea')){
      const proto=node.localName==='textarea'?HTMLTextAreaElement:HTMLInputElement
      const {set}=Object.getOwnPropertyDescriptor(proto.prototype,'value')
      Object.defineProperty(node,'value',{get(){window.reads++;throw new Error('Value read')},set})
    }
    const prose=document.querySelector('#prose')
    for(const key of ['innerText','textContent']){
      Object.defineProperty(prose,key,{get(){window.reads++;throw new Error('Unrelated text read')}})
    }
  })
  for(const selector of ['#project','#notes','#phase','#results-input']){
    await page.locator(selector).pressSequentially('Private')
    await page.locator(selector).press('Tab')
  }
  await click('.done')
  assert.deepEqual(await steps(),['Demo · Vul ‘Project’, ‘Inhoud’, ‘Fase’, ‘Resultaten’ in','Demo · Opslaan'])
  assert.equal(await page.evaluate(()=>window.reads),0)
  await mount('home','<div class="wp-row"><div class="wp-col-name"><a href="/f/1290"><strong>Rapport.pdf</strong><small>Unshared</small></a></div></div>')
  await click('.wp-col-name strong')
  await mount('mail','<div class="lijst"><div class="rij"><span class="rij__titel">Unshared subject</span><p>Unshared message</p></div></div>')
  await click('.rij__titel')
  await mount('planner','<div id="wp-planner"><div class="pl-card"><div class="pl-card-title"><button>Weekplanning</button></div></div></div>')
  await click('.pl-card button')
  assert.deepEqual((await steps()).slice(-3),['Start · Bestand ‘Rapport.pdf’ openen','Mail · E-mail openen','Planner · Kaart ‘Weekplanning’ openen'])
  assert.deepEqual(await skips(),[[]])
  console.log('OK · static form labels without reading values, short file and card names, no subject or body')

  await recorder('start')
  await mount('demo','<dialog><form><label>Onderwerp<input></label><button>Bewaren</button></form></dialog>')
  await page.evaluate(()=>document.querySelector('dialog').showModal())
  await fill('dialog input')
  await click('dialog button')
  assert.deepEqual(await steps(),['Demo · Vul ‘Onderwerp’ in','Demo · Bewaren'])
  await mount('demo','<dialog><form><input type="password"><button>Unshared</button></form></dialog>')
  await page.evaluate(()=>document.querySelector('dialog').showModal())
  await click('dialog button')
  assert.deepEqual(await steps(),['Demo · Vul ‘Onderwerp’ in','Demo · Bewaren'])
  console.log('OK · normal modal form and protected password dialog')
  await mount('demo','<button id="a">Vorige</button><button id="b">Volgende</button>')
  const start=limit=>page.evaluate(limit=>{ui.create(limit);ui.recorder.start()},limit)
  const limits=()=>page.evaluate(()=>ui.limit)
  await start(3)
  await click('#a')
  await click('#b')
  await click('#a')
  await click('#b')
  assert.equal(await resume([0]),false)
  assert.deepEqual(await limits(),[['Demo · Vorige','Demo · Volgende','Demo · Vorige']])
  assert.deepEqual(await steps(),(await limits())[0])
  await start(200)
  for(let n=0;n<41;n++)await click(n%2?'#b':'#a')
  assert.equal((await steps()).length,40)
  assert.deepEqual(await limits(),[await steps()])
  await start()
  await page.evaluate(()=>{
    ui.label='Overzicht van de dagelijkse werkzaamheden'
    document.querySelector('#a').textContent='Overzicht van de klantgesprekken van volgende week bekijken'
    document.querySelector('#b').textContent='Overzicht van de klantgesprekken van vorige week bekijken'
  })
  for(let n=0;n<32;n++)await click(n%2?'#b':'#a')
  const capped=await steps()
  assert.ok(capped.length<40&&capped.join('\n').length<=3000&&capped.every(step=>step.length<=160))
  assert.ok(capped.join('\n').length+1+capped.at(-2).length>3000)
  assert.deepEqual(await limits(),[capped])
  await recorder('destroy')
  await recorder('start')
  await recorder('resume')
  const idle=await page.evaluate(()=>ui.reads)
  await click('#a')
  await click('#wp-rail [data-app=files]')
  await pane.locator('#recent').click()
  assert.equal(await page.evaluate(()=>ui.reads),idle)
  assert.deepEqual(await recorder('stop'),[])
  assert.equal(await resume([]),false)
  console.log('OK · hard and soft limits, no callback or live surface read after destroy')

  await mount('calendar',`<div class="new-event-today-view-section">
    <button id="new-event">Afspraak</button><button aria-haspopup="menu" id="views" aria-label="Acties"></button>
    </div><ul role="menu"><li><button role="menuitem"><span class="action-button__text">Week</span></button></li></ul>`)
  await page.evaluate(()=>ui.create())
  await recorder('start')
  await click('#views')
  assert.deepEqual(await steps(),[])
  await click('.action-button__text')
  await click('#new-event')
  assert.deepEqual(await steps(),['Agenda · Weergave ‘Week’ openen','Agenda · Nieuwe afspraak'])
  assert.deepEqual(await skips(),[])
  await recorder('stop')
  await mount('calendar',`<div class="action-item__popper" style="opacity:0"><ul role="menu"><li>
    <button role="menuitem" id="week"><span class="view-week-icon"></span>Never record this label</button>
    <button role="menuitem" id="month"><span class="view-module-icon"></span>Never record this label</button>
    </li></ul></div><div class="fc-view-harness-active"><div style="height:140px"></div></div>`)
  await recorder('start')
  await click('#week')
  assert.deepEqual(await steps(),[])
  await page.evaluate(()=>document.querySelector('.fc-view-harness-active div').className='fc-timeGridWeek-view')
  await page.waitForFunction(()=>ui.steps.length===1)
  await click('#month')
  await recorder('pause')
  await page.evaluate(()=>document.querySelector('.fc-view-harness-active div').className='fc-dayGridMonth-view')
  await recorder('resume')
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,130)))
  assert.deepEqual(await steps(),['Agenda · Weergave ‘Week’ openen'])
  assert.deepEqual(await skips(),[])
  await recorder('stop')
  console.log('OK · confirmed calendar grid after menu transitions and cancellation on pause')

  await load(true)
  await mount('demo','<label>Project<input id="name"></label><button>Save</button><button role="tab">Draft</button>')
  await recorder('start')
  await fill('#name')
  await click('#content button:first-of-type')
  await click('#content button[role=tab]')
  assert.deepEqual(await steps(),['Demo · Fill in ‘Project’','Demo · Save'])
  assert.deepEqual(await skips(),[[]])
  await mount('tasks',tasks)
  await page.evaluate(()=>{ui.label='Tasks'})
  await fill('#titel')
  await fill('#notes')
  await click('#toggle')
  await fill('#zoek')
  assert.deepEqual((await steps()).slice(-3),['Tasks · Fill in ‘Title’, ‘Notes’','Tasks · Change ‘Afgerond’','Tasks · Search'])
  await mount('mail','<div class="lijst"><div class="rij">Unshared</div></div>')
  await click('.rij')
  assert.equal((await steps()).at(-1),'Mail · Open email')
  await recorder('stop')
  await page.evaluate(async ()=>{
    ui.switch('files',true)
    await ui.pane('https://foreign.invalid/nc/index.php/apps/files/')
    ui.recorder.start()
  })
  await pane.locator('#recent').click()
  await recorder('pause')
  await page.evaluate(()=>{document.querySelector('#wp-stage').replaceChildren();return ui.pane()})
  await pane.locator('#recent').click()
  assert.deepEqual(await steps(),[])
  await recorder('resume')
  await pane.locator('#recent').click()
  await recorder('stop')
  await pane.locator('#focus').click()
  assert.deepEqual(await steps(),['Bestanden · Recent'])
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0])
  assert.deepEqual(errors,[])
  assert.deepEqual(unexpected,[])
  console.log('OK · English labels, cross-origin rejection and paused frame replacement')
}finally{await browser.close()}
