// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {allowedDocument} from './bee-generic.js'
import {activeApp,candidate,describe,launchTarget,calendarChoice,shownCalendarView} from './cowork-recorder-actions.js'

// Opt-in, local and descriptive only. No raw event log or command handles.
// Each callback gets an independent snapshot suitable for the review screen.
export function createRecorder({surface,onSteps=()=>{},onLimit=()=>{},onSkip=()=>{},limit=40}){
  const maxSteps=Number.isInteger(limit)&&limit>0?Math.min(limit,40):40
  let state='idle',skipped=false,steps=[],fields=null,pending=null,pane=null,observer=null,stage=null

  function skip(){
    if(!skipped){skipped=true;onSkip()}
  }
  function append(label,action){
    if(state!=='recording')return
    let next=steps.slice(),group=null,line=action.text
    if(action.field){
      const format=names=>label+' · '+t('Vul {fields} in',{fields:names.map(name=>'‘'+name+'’').join(', ')})
      group={label,names:[action.field]}
      if(fields?.label===label){
        if(fields.names.includes(action.field))return
        const names=[...fields.names,action.field]
        if(names.length<=6&&format(names).length<=160){
          group.names=names
          next.pop()
        }
      }
      line=format(group.names)
    }else if(label)line=label+' · '+line
    if(!line||line.length>160)return skip()
    if(line===steps.at(-1))return
    next.push(line)
    const length=next.join('\n').length
    if(length<=3000){
      steps=next
      fields=group
      onSteps(steps.slice())
    }
    if(state==='recording'&&(steps.length>=maxSteps||length>=3000))onLimit(stop())
  }

  function current(){
    if(state!=='recording'||document.hidden||document.body.matches('.wp-assistant-cover,.wp-switching'))return null
    // Re-resolve the authenticated app and document on every interaction.
    // A cached iframe can have changed user, origin, application or route.
    try{return activeApp(surface())}catch{return null}
  }

  let choice=null,checkTimer
  function cancelChoice(){
    clearTimeout(checkTimer)
    choice=null
  }
  function checkView(){
    if(!choice)return
    const active=current()
    if(active?.app!=='calendar'||choice.doc!==active.doc)return cancelChoice()
    const text=shownCalendarView(active.doc,choice)
    if(text){
      cancelChoice()
      append(active.label,{text})
    }else if(performance.now()>=choice.until){
      cancelChoice()
      skip()
    }else checkTimer=setTimeout(checkView,60)
  }

  function record(event){
    if(!event.isTrusted||state!=='recording'||document.hidden||!event.target?.closest||
       event.type==='click'&&(event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey))return
    const target=event.target
    if(document.body.matches('.wp-assistant-cover,.wp-switching')||!candidate(target,event.type))return
    const app=current()
    if(!app)return skip()
    if(choice){
      clearTimeout(checkTimer)
      checkView()
      if(choice){cancelChoice();skip()}
    }
    if(event.type==='click'){
      if(app.app==='calendar'&&target.ownerDocument===app.doc){
        const view=calendarChoice(target)
        if(view){
          choice={...view,doc:app.doc,until:performance.now()+1400}
          checkTimer=setTimeout(checkView,30)
          return
        }
      }
      const id=launchTarget(target,app)
      if(id){
        pending={id,until:performance.now()+15000}
        return
      }
    }
    if(app.doc!==target.ownerDocument){
      if(target.ownerDocument===document&&target.closest('#wp-rail,#wp-launcher'))skip()
      return
    }
    const action=describe(app,target,event.type)
    if(!action)return skip()
    pending=null
    append(app.label,action)
  }

  function bind(doc,attach){
    if(!doc)return
    for(const type of ['click','change']){
      if(attach)doc.addEventListener(type,record,true)
      else doc.removeEventListener(type,record,true)
    }
  }

  function refresh(){
    if(state!=='recording')return
    const active=current()
    const frameDoc=active&&active.doc!==document?active.doc:null
    if(frameDoc!==pane){
      bind(pane,false)
      pane=frameDoc
      bind(pane,true)
      fields=null
    }
    // A pane may be preloaded, replaced or moved without user intent.
    // Only a trusted app choice followed by the matching live view counts.
    if(!pending)return
    if(document.hidden||pending.until<performance.now()){pending=null;return}
    if(active?.app===pending.id){
      pending=null
      if(allowedDocument(active.doc))append('',{text:t('App openen · {name}',{name:active.label})})
      else skip()
    }
  }

  function loaded(event){
    if(event.target?.matches?.('#wp-stage > iframe.wp-app-pane[data-wp-pane]'))refresh()
  }
  function observe(){
    observer.disconnect()
    observer.observe(document.body,{childList:true,attributes:true,attributeFilter:['class','data-wp-view']})
    stage=document.getElementById('wp-stage')
    if(!stage)return
    // Watch only pane lifetimes. User content and the assistant are never
    // mutation targets, even when the host mounts them inside the stage.
    observer.observe(stage,{childList:true})
    for(const frame of stage.querySelectorAll(':scope > iframe'))
      observer.observe(frame,{attributes:true,attributeFilter:['class','inert','hidden','data-wp-pane']})
  }
  function attach(){
    state='recording'
    bind(document,true)
    document.addEventListener('load',loaded,true)
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('hashchange',refresh)
    window.addEventListener('popstate',refresh)
    window.addEventListener('pagehide',stop)
    observer=new MutationObserver(changes=>{
      if(!observer)return
      if(!stage?.isConnected||changes.some(({target})=>target===stage))observe()
      refresh()
    })
    observe()
    refresh()
  }
  function detach(){
    cancelChoice()
    bind(document,false)
    bind(pane,false)
    document.removeEventListener('load',loaded,true)
    document.removeEventListener('visibilitychange',refresh)
    window.removeEventListener('hashchange',refresh)
    window.removeEventListener('popstate',refresh)
    window.removeEventListener('pagehide',stop)
    observer?.disconnect()
    pane=observer=stage=pending=fields=null
  }
  function start(){
    if(state==='destroyed')return
    stop()
    steps=[]
    skipped=false
    attach()
    onSteps([])
  }
  function pause(){
    if(state!=='recording')return
    state='paused'
    detach()
  }
  function resume(keptSteps){
    if(state!=='paused')return false
    // A review can remove steps but cannot invent, reorder or replay content.
    let trimmed=false
    if(keptSteps!==undefined){
      if(!Array.isArray(keptSteps)||keptSteps.length>steps.length)return false
      let previous=-1
      const kept=[]
      for(const index of keptSteps){
        if(!Number.isInteger(index)||index<=previous||index>=steps.length)return false
        kept.push(steps[index])
        previous=index
      }
      trimmed=kept.length!==steps.length
      steps=kept
    }
    attach()
    if(trimmed)onSteps(steps.slice())
    return true
  }
  function stop(){
    if(state==='recording')detach()
    if(state!=='destroyed')state='idle'
    return steps.slice()
  }
  function destroy(){
    stop()
    state='destroyed'
    steps=[]
  }
  return {start,pause,resume,refresh,stop,destroy}
}
