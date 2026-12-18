// SPDX-License-Identifier: AGPL-3.0-or-later
// No Nextcloud account or build is needed. A real Chromium/Vue page provides
// local controls and a fake asynchronous save operation, never a live backend.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync(local)?local:undefined)})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:840}})
  const errors=[],requests=[]
  page.on('pageerror',error=>errors.push(error.message))
  const start='https://onespace.invalid/apps/onespace/'
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    requests.push(url.pathname)
    if(url.href===start)return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <html lang="nl"><head><script type="importmap">{"imports":{"@nextcloud/initial-state":"/state.js"}}</script>
      <style>button {min-width:32px;min-height:26px}a {display:inline-block}body {font:16px sans-serif}</style></head>
      <body><div id="mount"></div><script type="module">
        import {createApp,nextTick,reactive} from '/vue.js'
        import {pageControls,controlLabels,sameControl} from '/bee-controls.js'
        let instance
        window.ui={
          state:null,writes:[],
          mount(template,app){
            instance?.unmount()
            this.app=app
            this.writes=[]
            const state=this.state=reactive({draft:'',canWrite:true,error:false,target:'Team',busy:false,votes:'Unshared'})
            const save=async (action,value)=>{
              if(!state.canWrite||state.busy)return false
              state.busy=true
              await new Promise(resolve=>setTimeout(resolve,10))
              state.busy=false
              if(state.error)return false
              this.writes.push({action,value})
              return true
            }
            instance=createApp({template,setup:()=>({state,save})})
            instance.mount('#mount')
          },
          controls(){return pageControls({app:this.app,doc:document},{app:this.app,sections:[]})},
          labels(){return controlLabels(this.controls()).map(item=>item.label)},
          sameControl,nextTick,pageControls,
        }
      </script></body></html>`})
    if(url.origin!==new URL(start).origin)return route.abort()
    if(url.pathname==='/state.js')return route.fulfill({contentType:'text/javascript',body:'export const loadState=(app,key,fallback)=>fallback'})
    const source=url.pathname==='/vue.js'?'../node_modules/vue/dist/vue.esm-browser.prod.js':
      /^\/(?:bee-(?:controls|native|generic|internal|fields|calendar|calendar-time|teams|screen|editor|editor-text|card-editor|task-editor|viewer|office|excel|office-channel|office-content|universal)|i18n)\.js$/.test(url.pathname)?(url.pathname.startsWith('/bee-')?'../src/assistant':'../src')+url.pathname:''
    if(!source)return route.abort()
    return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL(source,import.meta.url))})
  })
  await page.goto(start)
  await page.waitForFunction(()=>window.ui)
  const initial=requests.length
  async function mount(app,template){
    const labels=await page.evaluate(({template,app})=>{
      ui.mount(template,app)
      return ui.labels()
    },{template,app})
    assert.ok(labels.length<=50&&labels.every(label=>label.length<=100))
    assert.doesNotMatch(labels.join(' '),/@|https?:|example\.|unshared|hiddenword|do-not-send|admin|password|token|secret|delete/i)
    assert.deepEqual(await page.evaluate(()=>ui.writes),[])
    return labels
  }

  const file=(href,name,attrs='')=>'<div class="wp-row"><div class="wp-col-name"><a href="'+href+'" '+attrs+'><strong>'+name+'</strong></a></div></div>'
  const home='<main id="onespace-home"><nav class="wp-tabs"><button aria-pressed="false">Favorieten</button></nav>'+
    file('/f/71','Agenda.pdf')+file('/f/71','Agenda.pdf')+file('/f/72','Unshared','hidden')+
    file('/f/73','Duplicate')+file('/f/74','Duplicate')+file('/f/75','person@example.test')+
    file('/evil/f/71','Unshared')+file('/f/71?download=1','Unshared')+file('https://example.net/f/3','Unshared')+
    file('/f/4','Unshared','download')+file('/f/5','Unshared','target="_blank"')+
    '<button class="wp-mobile-settings">Unshared</button></main>'
  assert.deepEqual(await mount('home',home),['Bestandslijst ‘Favorieten’ openen','Bestand ‘Agenda.pdf’ openen'])
  assert.equal(await page.evaluate(()=>{
    const file=ui.controls().find(c=>c.element.tagName==='A')
    file.element.href='/f/89'
    return ui.sameControl(file,ui.controls().find(c=>c.element.tagName==='A'))===true
  }),false)

  const tasks=`<main id="wp-tasks">
    <div class="wt-heading"><button class="wt-primary wt-new-task" :key="state.target"
      :onespaceAction.prop="state.canWrite && !state.draft ? value=>save('new',value) : null">Nieuwe taak</button></div>
    <div class="wt-toolbar"><label class="wt-search"><input type="search"></label></div>
    <div class="wt-quick"><form><input v-model="state.draft"></form><span v-if="!state.draft" class="wt-destination">{{state.target}}</span></div>
    <ul class="wt-rows">
      <li class="wt-row" data-task="/private/do-not-send">
        <button class="wt-check" aria-pressed="false" :disabled="!state.canWrite" :onespaceAction.prop="()=>save('complete')"></button>
        <button class="wt-open"><span class="wt-title"><span>Briefing</span></span><span class="wt-meta"><span>Team</span></span></button>
        <button class="wt-remove">Delete</button>
      </li>
      <li class="wt-row"><button class="wt-check" aria-pressed="false" disabled :onespaceAction.prop="()=>save('readonly')"></button>
        <button class="wt-open"><span class="wt-title"><span>Read-only</span></span><span class="wt-meta"><span>Other</span></span></button></li>
    </ul></main>`
  const labels=await mount('tasks',tasks)
  assert.ok(labels.includes('Taak maken in ‘Team’')&&labels.includes('Taak ‘Briefing’ voltooien · Team'))
  assert.ok(labels.includes('Taak ‘Read-only’ openen')&&labels.includes('Zoeken in taken'))
  const taskResult=await page.evaluate(async ()=>{
    const write=()=>ui.controls().find(c=>c.kind==='fill'&&c.mutation)
    const complete=()=>ui.controls().find(c=>c.kind==='activate'&&c.mutation)
    const all=ui.controls()
    const result={safe:all.some(c=>c.mutation&&c.safe),count:all.filter(c=>c.mutation).length}
    result.blank=await write().run('   ')
    result.url=await write().run('https://example.org')
    const original=write()
    const pending=original.run('Plan direct')
    result.early=ui.writes.length
    result.saved=await pending
    result.duplicate=await original.run('Duplicate')
    result.complete=await complete().run()
    ui.state.error=true
    result.failure=await write().run('Denied')
    const stale=write()
    ui.state.target='Other'
    await ui.nextTick()
    result.stale=await stale.run('Stale')
    result.identity=ui.sameControl(stale,write())
    ui.state.draft='Unshared'
    await ui.nextTick()
    result.draftBlocked=!write()&&ui.state.draft==='Unshared'
    ui.state.canWrite=false
    await ui.nextTick()
    result.readOnly=!complete()
    result.writes=ui.writes
    return result
  })
  assert.deepEqual(taskResult,{safe:false,count:2,blank:false,url:false,early:0,saved:true,duplicate:false,complete:true,
    failure:false,stale:false,identity:false,draftBlocked:true,readOnly:true,writes:[{action:'new',value:'Plan direct'},{action:'complete',value:undefined}]})

  const partial=await mount('tasks',tasks.replace('class="wt-destination"','class="wt-destination" style="display:block;width:8px;overflow:hidden"'))
  assert.ok(!partial.some(s=>s.startsWith('Taak maken in ')))
  const hidden=await mount('tasks',tasks.replace('class="wt-rows"','class="wt-rows" style="position:absolute;top:2000px"'))
  assert.ok(!hidden.some(s=>s.includes('Briefing')||s.includes('Read-only')))

  const board=`<main id="wp-planner"><div class="pl-project"><button class="pl-title"><span class="pl-truncate">Brand</span></button><button class="pl-new">Nieuwe kaart</button></div>
    <nav class="pl-tabs"><button aria-current="page">Bord</button><button>Sprints</button><button>Planning Poker</button></nav>
    <div class="pl-board"><section class="pl-lane" data-list-id="internal-lane">
      <div class="pl-lane-head"><h3 class="pl-lane-title"><span class="pl-truncate">Ready</span></h3>
      <button class="pl-lane-add" :onespaceAction.prop="state.canWrite ? value=>save('card',value) : null">+</button></div>
      <article class="pl-card" data-card="internal-card"><div class="pl-card-title"><button>Design</button></div></article>
      <form hidden><button type="submit">Unshared</button></form>
    </section></div>
    <div class="pl-poker"><button>{{state.votes}}</button></div><button class="pl-share">Unshared</button>
  </main>`
  const planner=await mount('planner',board)
  assert.ok(planner.includes('Kaart ‘Design’ openen')&&planner.includes('Kaart maken in ‘Ready’ op bord ‘Brand’'))
  assert.ok(planner.includes('Plannerweergave ‘Sprints’ openen')&&planner.includes('Formulier voor een nieuwe kaart openen'))
  assert.doesNotMatch(planner.join(' '),/internal-/)
  assert.deepEqual(await page.evaluate(async ()=>{
    const create=ui.controls().find(c=>c.mutation)
    const invalid=await create.run('a '.repeat(130))
    const saved=await create.run('New card')
    ui.state.canWrite=false
    await ui.nextTick()
    return {invalid,saved,blocked:!ui.controls().some(c=>c.mutation),writes:ui.writes}
  }),{invalid:false,saved:true,blocked:true,writes:[{action:'card',value:'New card'}]})
  assert.deepEqual(await mount('planner',board.replace('<main id="wp-planner">','<main id="wp-planner"><form class="pl-quick-add"><input value="Unshared"></form>')),[])
  assert.deepEqual(await mount('planner',board.replace('<main id="wp-planner">','<main id="wp-planner"><dialog open>Unshared</dialog>')),[])

  const bookings=`<main id="wp-bookings"><div class="bk-heading"><div class="bk-actions"><button class="bk-primary">New</button></div></div>
    <div class="bk-detail"><div class="bk-actions"><button class="bk-primary">Unshared</button></div></div>
    <div class="bk-month"><div class="bk-month-bar"><h3>Maart 2027</h3></div><div class="bk-grid">
      <button aria-pressed="false">25</button><button disabled aria-pressed="false">26</button></div></div>
    <div class="bk-invite"><textarea>Unshared</textarea></div></main>`
  assert.deepEqual(await mount('bookings',bookings),['Formulier voor een nieuwe afspraaklink openen','Vrije tijden bekijken voor 25 Maart 2027'])
  assert.deepEqual(await mount('bookings',bookings.replace('class="bk-primary"','disabled class="bk-primary"')),['Vrije tijden bekijken voor 25 Maart 2027'])
  const first='<main id="wp-bookings"><div class="bk-start"><button class="bk-primary">First</button></div></main>'
  assert.deepEqual(await mount('bookings',first),['Formulier voor een nieuwe afspraaklink openen'])
  assert.deepEqual(await mount('bookings',first.replace('<button','<button disabled')),[])
  assert.deepEqual(await page.evaluate(async ()=>{
    const apps=new Map([
      ['calendar',{name:'Agenda',href:'/apps/calendar/'}],
      ['bookings',{name:'Afspraaklinks',href:'/apps/onespace/#/calendar/bookings',parent:'calendar'}],
    ])
    const log=[]
    const owner={app:'calendar',doc:document,apps,flow:true,navigate:(target,signal)=>{
      if(signal.aborted)return false
      log.push(target)
      return true
    }}
    const targets=()=>ui.pageControls(owner,{app:owner.app,sections:[]}).filter(c=>c.destination)
    const calendar='<div class="app-calendar"><div class="wp-calendar-tools"><nav class="wp-calendar-switch">'+
      '<button class="wp-calendar-bookings">Afspraaklinks</button></nav></div></div>'
    ui.mount(calendar,'calendar')
    const forward=targets()
    await forward[0].run(null,new AbortController().signal)
    forward[0].element.hidden=true
    const hidden=targets().length
    owner.app='bookings'
    const back='<main id="wp-bookings"><nav class="wp-calendar-switch"><button class="bk-agenda">Agenda</button></nav></main>'+
      '<div id="wp-rail"><div class="wp-pinned"><a data-app="calendar" href="/apps/calendar/"><span>Agenda</span></a></div></div>'
    ui.mount(back,'bookings')
    const reverse=targets()
    await reverse[0].run(null,new AbortController().signal)
    owner.navigate=null
    return {log,hidden,blocked:targets().length,ids:[...forward,...reverse].map(c=>c.id)}
  }),{log:['bookings','calendar'],hidden:0,blocked:0,ids:['nav_bookings','nav_calendar']})
  assert.deepEqual(errors,[])
  assert.equal(requests.length,initial)
  console.log('OK internal actions, targets, Vue bindings, save/failure, permissions, drafts and clipping')
}finally{
  await browser.close()
}
