// SPDX-License-Identifier: AGPL-3.0-or-later
import {button,node} from '../shell-dom'
import {t} from '../i18n.js'
import {canHit,safeActionValue,sameControl} from './bee-controls'

const identifier=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(value)
const keys=['type','version','id','pageId','controlId','kind','value','requiresApproval']

// No action is restored on a refresh or a conversation change. A new page ID
// invalidates both a pending approval and any late responses from the old UI.
export function approvals({send,getPage,recheck,notify,refresh,afterStep,returnFocus}){
  const area=node('section','wp-approval')
  area.hidden=true
  area.setAttribute('aria-labelledby','wp-approval-heading')
  const overline=node('span','wp-approval-app')
  const title=node('h3','',t('Actie goedkeuren?'))
  title.id='wp-approval-heading'
  const summary=node('strong','wp-approval-label')
  const value=node('p','wp-approval-value')
  const hint=node('p','wp-approval-hint')
  const controls=node('div','wp-share-buttons')
  const reject=button(t('Weigeren'),null,'wp-approval-deny')
  const approve=button(t('Goedkeuren'),null,'wp-approval-accept')
  const once=button(t('Eenmalig'),null,'wp-approval-once')
  const remember=node('p','wp-approval-hint')
  controls.append(reject,once,approve)
  const info=node('div','wp-approval-info')
  info.setAttribute('aria-live','polite')
  info.append(overline,title,summary,value,hint,remember)
  area.append(info,controls)
  const requests=new WeakMap()
  // Only successful, explicitly remembered actions live in this panel.
  // Never save field contents or URLs to browser storage. A matching grant
  // still requires a freshly offered control and a complete DOM recheck.
  const grants=new Set()
  function grantKey({page,control}){
    const binding=control.binding
    const operation=control.operation
    // Permission to repeat a particular operation is independent of entered
    // text, never of the active app or of its source of data.
    return JSON.stringify([page.app,page.screenOnly,control.kind,operation||control.label,control.unknown,control.mutation,
      operation?'':control.unknown&&!control.element.matches('a')?page.title:binding])
  }
  let pending=null,running=null,expires
  function reply(request,status,nextPageId){
    send({type:'onespace:page-action-result',id:request.id,pageId:request.pageId,status,...(nextPageId?{nextPageId}:{})})
  }
  function reset(){
    pending=null
    clearTimeout(expires)
    const focused=area.contains(document.activeElement)
    area.hidden=true
    if(focused)returnFocus?.()
    overline.textContent=summary.textContent=value.textContent=hint.textContent=''
  }
  function cancel(status='stale'){
    if(running){
      running.controller.abort()
      reply(running.request,status)
      running=null
    }
    if(!pending)return
    const {request}=pending
    reset()
    reply(request,status)
    if(status==='denied')notify(t('Actie geweigerd.'))
    else notify(t('De pagina of de selectie is gewijzigd. Vraag de actie opnieuw aan.'))
  }
  function current(item){
    if(getPage()!==item.page||document.hidden||document.body.matches('.wp-switching,.wp-assistant-cover'))return null
    try{
      const latest=recheck(item.request.controlId)
      return sameControl(item.control,latest)&&canHit(latest.element,latest.allowedDialog)?latest:null
    }catch{return null}
  }
  async function apply(item,save=false){
    if(running)return reply(item.request,'busy')
    const live=current(item)
    if(!live||Date.now()>=item.until){
      reset()
      reply(item.request,'stale')
      notify(t('Deze actie is verlopen. Vraag de actie opnieuw aan.'))
      refresh()
      return
    }
    item.controller=new AbortController()
    running=item
    reset()
    if(item.page.flow)notify(t('Bezig met {action}',{action:live.label}))
    let applied=false
    try{applied=(await live.run(item.request.value,item.controller.signal))===true}catch{}
    if(running!==item)return
    const stillCurrent=getPage()===item.page
    let nextPageId
    if(applied&&stillCurrent&&item.page.flow){
      try{nextPageId=await afterStep(item.page,item.controller.signal,live.destination)}catch{}
      if(live.destination&&!nextPageId)applied=false
    }
    if(running!==item)return
    if(applied&&save&&!item.request.requiresApproval&&stillCurrent&&item.page.flow&&item.page.approval==='remember')grants.add(grantKey(item))
    running=null
    reply(item.request,applied?'applied':'failed',nextPageId)
    if(stillCurrent){
      if(!applied)notify(t('De actie is niet gelukt. Controleer de app.'))
      else notify(live.kind==='fill'&&!live.mutation?t('Ingevuld. Er is niets verstuurd.'):t('Actie uitgevoerd.'))
      refresh(applied)
    }
  }
  approve.addEventListener('click',event=>{
    if(event.isTrusted&&pending&&canHitButton(approve))void apply(pending,true)
  })
  once.addEventListener('click',event=>{
    if(event.isTrusted&&pending&&!once.hidden&&canHitButton(once))void apply(pending)
  })
  function dismiss(status){
    if(!pending)return
    cancel(status)
    refresh()
  }
  reject.addEventListener('click',event=>{if(event.isTrusted)dismiss('denied')})
  // These are host controls, deliberately excluded from canHit and the model.
  function canHitButton(btn){
    const r=btn.getBoundingClientRect()
    return !area.hidden&&r.width>0&&r.height>0&&btn.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
  }
  function receive(request){
    if(request?.type==='bee-flow:page-cancel'&&request.version===1){
      const current=pending||running
      if(current&&request.id===current.request.id&&request.pageId===current.page.pageId)cancel()
      return
    }
    if(request?.type!=='bee-flow:page-action'||request.version!==1||!identifier(request.id)||!identifier(request.pageId))return
    const page=getPage()
    if(!page||page.pageId!==request.pageId)return reply(request,'stale')
    if(!requests.has(page))requests.set(page,new Set())
    const seen=requests.get(page)
    if(seen.has(request.id))return reply(request,'stale')
    if(seen.size>=200)return reply(request,'failed')
    seen.add(request.id)
    if(pending||running)return reply(request,'busy')
    if(Object.keys(request).some(k=>!keys.includes(k))||typeof request.requiresApproval!=='boolean'||!identifier(request.controlId)||
       (request.kind==='fill'?!safeActionValue(request.value):request.value!==undefined))return reply(request,'failed')
    const control=page.controls.find(c=>c.id===request.controlId)
    if(!control||request.kind!==control.kind)return reply(request,'stale')
    const item={request,control,page,until:Date.now()+90000}
    if(!current(item)){
      reply(request,'stale')
      // A late layout change may have escaped the page observer. Re-read
      // the surface for the next command, never replay the rejected one.
      refresh()
      return
    }
    const learning=page.flow&&!request.requiresApproval&&page.approval==='remember'
    if(page.flow&&!request.requiresApproval&&(page.approval==='all'||learning&&grants.has(grantKey(item))))return void apply(item)
    if(page.approval==='safe'&&!request.requiresApproval&&control.safe&&!control.unknown&&!control.mutation)return void apply(item)
    pending=item
    notify('')
    overline.textContent=page.label
    title.textContent=page.flow&&request.requiresApproval&&['all','remember'].includes(page.approval)?
      t('Bee Flow vraagt om je akkoord'):t('Actie goedkeuren?')
    summary.textContent=control.confirmation||control.label
    once.hidden=remember.hidden=!learning
    approve.textContent=learning?t('Toestaan en onthouden'):t('Goedkeuren')
    remember.textContent=learning?t('Onthouden geldt voor deze actie in {app}, ook met andere invoer, totdat je stopt met delen.',{app:page.label}):''
    value.hidden=control.kind!=='fill'
    value.textContent=request.value||''
    hint.textContent=control.unknown&&control.kind==='fill'?t('Deze app kan de tekst meteen opslaan. Controleer het veld voordat je akkoord gaat.'):
      control.unknown?t('Deze app bepaalt wat de knop doet. Controleer de knop op de pagina voordat je akkoord gaat.'):
      control.kind==='fill'&&!control.mutation?t('Alleen het lege veld wordt ingevuld. Er wordt niets verstuurd.'):
      learning?'':t('Deze toestemming geldt eenmalig voor de getoonde actie.')
    hint.hidden=!hint.textContent
    area.hidden=false
    info.scrollTop=0
    expires=setTimeout(dismiss,90000)
  }
  return {area,cancel,receive,forget(){grants.clear()},get waiting(){return !!pending},get running(){return !!running}}
}
