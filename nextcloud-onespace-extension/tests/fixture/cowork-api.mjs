// SPDX-License-Identifier: AGPL-3.0-or-later
// Deterministic API responses for the separate, locally built Hub. Requests
// stay in the Playwright context and every unexpected write fails the test.
import {readFileSync,realpathSync,statSync} from 'node:fs'
import {sep} from 'node:path'
import {app,compose,home,origin,outer} from './cowork-shell.mjs'

const prefix='/index.php/apps/app_api/proxy/bee_flow'
const frame='/exapps/bee_flow/'
const types={html:'text/html',css:'text/css',js:'text/javascript',mjs:'text/javascript',svg:'image/svg+xml',woff2:'font/woff2',png:'image/png',jpeg:'image/jpeg'}
const typesOfList=new Set(['/ai/labels','/agents/categories','/agents/favorites','/agents/published','/agents',
  '/api/kb','/ai/direct/conversations','/agents/conversations/all','/api/projects','/api/cowork/needs-you',
  '/api/cowork/desks','/api/skills','/api/step/chat-tools','/ai/mcp-servers/user-credentials','/ai/config/tiers-for-user'])
const user={id:'demo',name:'Demo',username:'demo',language:'en',role:'member',oneSpacePageVersion:2,oneSpaceFlow:true,onboarding_completed:true}
const spec={title:'Weekly review',prompt:'Summarise my open tasks.'}
const held={...spec,id:'a1',runCount:0,setup:{steps:'wanted'}}
const tested={
  automationId:'auto-1',approved:null,widens:[],upToDate:false,
  draft:{view:{steps:[],runOrder:[]},permissions:{},findings:[],fingerprint:'test-fingerprint'},
  tried:{status:'passed',current:true,required:true,blocksApproval:false,summary:{reads:[{title:'Tasks',items:4}],ai:1,held:1},problems:[],rounds:1},
  triedResult:{stepId:'s3',title:spec.title,text:'Four open tasks.'},
}
const responses={
  '/auth/user':{authenticated:true,user},
  '/auth/setup-status':{setupRequired:false,setupComplete:true,configured:true,deploymentMode:'selfhosted'},
  '/auth/my-permissions':{permissions:['chat','ai_chat','direct_chat','view_agent_hub']},
  '/auth/my-entitlements':{tier:'full',effective:{core:['automations'],integration:[],beta:[]}},
  '/api/modules/frontend':[],'/skills':[],'/api/languages/user/locales':{locales:['en']},
  '/api/cowork/policy/mine':{readOnly:false,ceiling:'asks_before_sending',unattendedApps:null},
  '/api/cowork/a1':held,'/api/cowork/a1/runs':{runs:[],total:0},
}

export async function offlineHub(page,path){
  const root=realpathSync(path)
  if(!statSync(root+'/index.html').isFile())throw Error('Missing built Agent Hub index.html')
  const writes=[],errors=[]
  const staticFile=(route,file)=>{
    const source=realpathSync(root+file)
    if(!source.startsWith(root+sep))throw Error('Invalid Hub asset path')
    return route.fulfill({contentType:types[file.split('.').at(-1)]||'application/octet-stream',body:readFileSync(source)})
  }
  const pages=new Map([['/apps/onespace/',home],[app,outer.replace(compose,frame)]])
  const calls=()=>writes.map(({name})=>name)
  page.on('pageerror',err=>errors.push(err.message))
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',async route=>{
    const req=route.request()
    const {origin:from,pathname:url}=new URL(req.url())
    if(from!==origin)return route.abort()
    const json=data=>route.fulfill({json:data})
    if(req.method()==='GET'){
      if(pages.has(url))return route.fulfill({contentType:'text/html',body:pages.get(url)})
      if(url.endsWith('/bee_flow/img/app.svg'))return route.fulfill({contentType:types.svg,body:'<svg xmlns="http://www.w3.org/2000/svg"/>'})
    }
    const name=url.startsWith(prefix+'/')?url.slice(prefix.length):url.startsWith(frame)?url.slice(frame.length-1):url
    if(req.method()==='GET'){
      if(url===frame)return staticFile(route,'/index.html')
      if(/^\/(?:assets|fonts|module-shims)\/[\w-]+(?:\/[\w-]+)*[\w.-]*$/.test(name))return staticFile(route,name)
      if(name==='/beeflow-runtime.js')return route.fulfill({contentType:'text/javascript',body:''})
      if(name==='/api/cowork')return json({maxSchedules:1,schedules:calls().includes(name)?[held]:[]})
      if(name==='/api/cowork/a1/plan')return json(tested)
      return json(responses[name]??(typesOfList.has(name)?[]:{}))
    }
    if(req.method()==='POST'){
      if(name==='/api/web-vitals')return json({})
      // After opening the assignment, Cowork remembers the chosen view.
      if(name==='/ai/user-settings'&&req.postData()==='{"coworkView":"orb"}')return json({})
      if(name==='/api/cowork'||name.startsWith('/api/cowork/')){
        writes.push({name,body:req.postDataJSON()})
        if(name==='/api/cowork/compose')return json({composed:true,...spec,repeatInterval:'daily',timeOfDay:'03:00'})
        if(name==='/api/cowork')return json(held)
        if(name==='/api/cowork/a1/plan/make')return json({job:{id:'j1',kind:'make',status:'running',phase:'thinking',steps:[]}})
        if(name==='/api/cowork/a1/plan/approve')return json({...tested,upToDate:true})
      }
    }
    errors.push(req.method()+' '+name)
    return route.abort()
  })
  return {writes,calls,errors}
}
