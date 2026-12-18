// SPDX-License-Identifier: AGPL-3.0-or-later
// Use the real Planner draft, controls and save handler. All HTTP is in memory.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import vue from '@vitejs/plugin-vue'
import {chromium} from 'playwright'
import {workspace} from './host.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const fixture=workspace+'/src/draft-fixture.js'
const planner={
  name:'planner-draft',
  resolveId(id){if(id===fixture)return fixture},
  load(id){if(id===fixture)return `
    import {createApp,h} from 'vue'
    import Planner from './planner/Planner.vue'
    createApp({render:()=>h(Planner,{path:'atlas/bord',active:true})}).mount('#wp-workspace')`},
}
async function bundle(root,entry,name,plugins=[]){
  const [result]=await build({root,configFile:false,plugins,logLevel:'error',
    define:{'process.env.NODE_ENV':JSON.stringify('production')},
    build:{write:false,lib:{entry,name,formats:['iife']}}})
  return result.output[0].code
}
const [app,bridge]=await Promise.all([
  bundle(workspace,'src/draft-fixture.js','Planner',[vue(),planner]),
  bundle(root,'src/assistant/bee-controls.js','controls'),
])
const css=['layout','shell','tasks','planner'].map(name=>readFileSync(workspace+'/onespace/css/'+name+'.css','utf8')).join('\n')
  .replace(/@font-face\s*\{[^}]*\}/g,'')
const url='https://onespace.invalid/apps/onespace/'
const people=[{name:'Lotte',id:'lotte',kind:'user',role:'owner'}]
const lists=['Te doen','Bezig','Klaar'].map((title,i)=>({title,id:'list'+i,done:i===2,limit:0,color:'#125fc2'}))
const board={id:'atlas',title:'Atlas',version:1,owner:'lotte',role:'owner',color:'#125fc2',description:'',
  people,members:people,lists,cards:[],labels:[],sprints:[],events:[],count:0,done:0}
const requests=[],errors=[]
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try{
  const page=await browser.newPage({viewport:{width:1440,height:1030},locale:'nl-NL',serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(5000)
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
    const req=route.request(),path=req.url().split('?')[0]
    if(path===url&&req.isNavigationRequest())return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <html lang="nl" data-locale="nl_NL"><head data-requesttoken="test"><style>
      html,body{height:100%;margin:0;--color-main-background:white;--color-main-text:#20252c}
      ${css}</style></head><body class="wp-shell wp-modern"><div id="wp-stage" class="wp-has-view">
      <div id="wp-workspace"></div></div></body></html>`})
    if(path===url+'planner/boards'&&req.method()==='GET')return route.fulfill({json:{boards:[board]}})
    if(path===url+'planner/boards/atlas'){
      if(req.method()==='GET')return route.fulfill({json:{board}})
      if(req.method()==='POST'){
        const {action,data}=req.postDataJSON()
        requests.push({action,data})
        if(action==='card.create'){
          board.cards.push({...data,id:'result',number:1,creator:'lotte',attachments:[],comments:[]})
          board.version++
          board.count++
          return route.fulfill({json:{board,id:'result'}})
        }
      }
    }
    errors.push(req.method()+' '+path)
    return route.abort()
  })
  await page.goto(url)
  await page.evaluate(()=>{
    window.OC={config:{modRewriteWorking:true}}
    window._oc_webroot=''
    const id='app_api_bee_flow_main',href='/apps/app_api/embedded/bee_flow/main'
    const panel={provider:'onespace_beeflow',id,alias:'bee-flow',name:'Bee Flow',
      script:'/apps/onespace_beeflow/js/assistant.js?v=1.0.0',icon:'/apps/app_api/proxy/bee_flow/img/app.svg'}
    window._nc_initial_state=new Map([
      ['#initial-state-onespace-home',{user:'lotte',name:'Lotte',creators:[]}],
      ['#initial-state-onespace-navigation',{user:'lotte',enabled:true,panel,apps:[{id,app:'app_api',href}],links:{files:'/apps/files/',[id]:href}}],
      ['#initial-state-onespace-i18n',{}],
    ])
  })
  await page.addScriptTag({content:app})
  await page.addScriptTag({content:bridge})
  const open=async()=>{
    await page.getByRole('button',{name:'Nieuwe kaart',exact:true}).click()
    await page.locator('dialog[open] form.pl-card-editor').waitFor()
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  }
  await open()
  await page.evaluate(()=>{
    const owner={app:'planner',doc:document,screenSupport:true,flow:true}
    window.getControls=()=>window.controls.pageControls(owner,{app:'planner'})
  })
  const discover=()=>page.evaluate(()=>Object.fromEntries(window.getControls().map(c=>[c.operation,c.id])))
  const run=(id,value)=>page.evaluate(async({id,value})=>{
    const selected=window.getControls().find(control=>control.id===id)
    return selected?await selected.run(value,new AbortController().signal):false
  },{id,value})
  const first=await discover()
  const key=(name,option='')=>'planner:editor:'+name+':new:'+option
  const fields=[['title','Feedback verwerken'],['description','Onderzoek de oorzaak.'],
    ['priority',undefined,'high'],['points','3'],['checks','Bevestig de oplossing'],['checks','Werk de handleiding bij']]
  assert(!first[key('save')])
  for(const [name,value,option] of fields){
    const id=first[key(name,option)]
    assert.match(id,/^field_\d+_\d+$/,name+' '+JSON.stringify(first))
    assert.equal((await discover())[key(name,option)],id,name)
    assert.equal(await run(id,value),true,name)
    assert.equal(requests.length,0)
  }
  const save=(await discover())[key('save')]
  assert.match(save,/^c\d+$/)
  assert.equal(await run(save),true)
  assert.equal(requests.length,1)
  assert.equal(requests[0].action,'card.create')
  const {title,description,priority,points,checks}=requests[0].data
  assert.deepEqual({title,description,priority,points},{title:'Feedback verwerken',description:'Onderzoek de oorzaak.',priority:'high',points:3})
  assert.deepEqual(checks.map(item=>item.text),['Bevestig de oplossing','Werk de handleiding bij'])
  await open()
  const second=await discover()
  assert.notEqual(first[key('description')],second[key('description')])
  assert.equal(await run(first[key('description')],'Wrong form'),false)
  await page.locator('dialog[open] [data-pl-field=title]').fill('Handmatig')
  assert.equal(await run(second[key('description')],'Wrong draft'),false)
  assert.equal(requests.length,1)
  assert.deepEqual(errors,[])
  console.log('Planner handles six ordered draft changes, separate save, form replacement and manual edits')
}finally{await browser.close()}
