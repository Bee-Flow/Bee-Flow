// SPDX-License-Identifier: AGPL-3.0-or-later
import {t,language} from '../i18n.js'
import {createRecorder} from './cowork-recorder'
import {coworkView} from './cowork-view'
import {requestId} from './bee-share'

// The host owns the recording. Only the user's reviewed list crosses into the
// existing Cowork wizard. Chat text, page grants and documents stay separate.
export function coworkPanel({surface,available,session,sharing,prepare,layout,send,exit,notify}){
  const {entry,area,controls,draw,title,list,intent}=coworkView()
  let coworkSession=null
  let phase='idle',owner=null,supported=false,recorder=null
  let steps=[],removed=[],limited=false,skipped=false,message=''
  let pending=null,timer=null,saved=false,discarding=false,closing=false
  const showing=()=>phase!=='idle'
  const watching=()=>phase==='recording'||phase==='paused'
  const visibleSteps=()=>steps.map((label,index)=>({label,index})).filter(row=>!removed.includes(row.index))
  const valid=()=>supported&&!!owner&&owner===session()
  function focus(target){
    if(target&&!target.hidden)target.focus({preventScroll:true})
  }
  function paint(target){
    entry.hidden=showing()||!supported||!available()
    draw({phase,rows:visibleSteps(),limited,skipped,removed:removed.length,
      shareActive:sharing(),message,discarding})
    layout({local:!area.hidden,watching:watching()&&!discarding,wizard:phase==='wizard'})
    focus(target)
  }
  function cleanup(abort=true){
    clearTimeout(timer)
    if(abort&&pending)send({type:'onespace:cowork-discard',id:pending})
    recorder?.destroy()
    recorder=owner=pending=null
    steps=[]
    removed=[]
    intent.value='steps'
    limited=skipped=discarding=closing=saved=false
    message=''
    phase='idle'
    document.removeEventListener('visibilitychange',visibility)
    window.removeEventListener('pagehide',reset)
    paint()
  }
  function end(close=false){
    const interrupted=phase!=='intro'
    cleanup()
    exit({close,interrupted})
    if(!close)focus(entry)
  }
  function reset(){
    if(showing())cleanup()
  }
  function refresh(){
    if(showing()&&!valid()){
      end()
      notify(t('De verbinding met Cowork is gewijzigd. De lokale opname is verwijderd.'))
      return
    }
    entry.hidden=showing()||!supported||!available()
    recorder?.refresh()
  }
  function open(event){
    if(!event.isTrusted||entry.hidden||showing()||!supported||!available())return
    owner=session()
    if(!owner)return
    phase='intro'
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('pagehide',reset)
    paint(controls.start)
  }
  function start(){
    if(!available())return end()
    prepare()
    recorder=createRecorder({surface,
      onSteps(next){steps=next;paint()},
      onLimit(next){
        limited=true
        steps=next
        phase='review'
        message=t('Opnamelimiet bereikt. Controleer de opgenomen stappen.')
        paint(title)
      },
      onSkip(){skipped=true;paint()},
    })
    phase='recording'
    paint(controls.pause)
    recorder.start()
  }
  function pause(reason=''){
    if(phase!=='recording')return
    recorder.pause()
    phase='paused'
    message=reason
    paint(reason?null:controls.resume)
  }
  function visibility(){
    if(document.hidden)pause(t('Gepauzeerd omdat je het tabblad verliet.'))
    else refresh()
  }
  function resume(){
    if(document.hidden||limited)return
    if(!recorder.resume(visibleSteps().map(row=>row.index)))return
    removed=[]
    phase='recording'
    message=''
    paint(controls.pause)
  }
  function review(reason=''){
    recorder.pause()
    message=reason
    phase='review'
    paint(title)
  }
  function remove(index){
    if(!Number.isInteger(index)||!steps[index]||removed.includes(index))return
    const position=visibleSteps().findIndex(row=>row.index===index)
    removed.push(index)
    message=t('Stap verwijderd.')
    paint()
    const buttons=list.querySelectorAll('button')
    focus(buttons[position]||buttons[position-1]||controls.undo)
  }
  function undo(){
    if(!removed.length)return
    const index=removed.pop()
    message=t('Stap teruggezet.')
    paint()
    focus(list.querySelector('[data-remove="'+index+'"]'))
  }

  // Never resend an ambiguous request. Retain the reviewed draft until its
  // owner explicitly discards it or Cowork confirms the task has been saved.
  function failed(reason){
    clearTimeout(timer)
    pending=null
    review(reason)
  }
  function create(){
    const labels=visibleSteps().map(row=>row.label)
    if(!labels.length||pending||!valid())return
    phase='sending'
    pending=requestId()
    message=t('Cowork openen…')
    paint(title)
    if(!send({type:'onespace:cowork-draft',id:pending,coworkSession,language,steps:labels,intent:intent.value})){
      return failed(t('Cowork is niet bereikbaar. Je stappen zijn hier bewaard.'))
    }
    timer=setTimeout(()=>{
      if(phase!=='sending')return
      send({type:'onespace:cowork-discard',id:pending})
      failed(t('Geen antwoord van Cowork. Controleer je verbinding en probeer het opnieuw.'))
    },8000)
  }
  function receive({type,id,status}){
    if(!pending||id!==pending)return
    if(!valid()){
      if(phase!=='wizard'||type!=='bee-flow:cowork-closed'||status!=='saved')return
      pending=coworkSession=null
      supported=false
      end()
      return 'detached'
    }
    if(type==='bee-flow:cowork-result'&&phase==='sending'){
      clearTimeout(timer)
      if(status==='accepted'){
        phase='wizard'
        message=''
        paint()
      }else if(status==='busy')failed(t('Bee Flow is nog bezig. Je stappen blijven hier staan.'))
      else if(status==='invalid')failed(t('Cowork kon deze stappen niet gebruiken. Controleer de lijst.'))
      else failed(t('Cowork is niet beschikbaar. Je stappen blijven hier staan.'))
    }else if(phase==='wizard'&&type==='bee-flow:cowork-saved'){
      saved=true
      recorder.destroy()
      recorder=null
      steps=[]
      removed=[]
      discarding=closing=false
      paint()
    }else if(phase==='wizard'&&type==='bee-flow:cowork-closed'&&['saved','cancelled'].includes(status)){
      pending=null
      discarding=closing=false
      if(status==='saved'||saved)end()
      else review()
    }
  }
  function keep(){
    discarding=closing=false
    paint(watching()?controls.resume:title)
  }
  function dismiss(close=false){
    if(!showing())return false
    if(discarding)keep()
    else if(!steps.length||saved)end(close)
    else{
      if(phase==='recording')pause()
      discarding=true
      closing=close
      paint(controls.keep)
    }
    return true
  }
  entry.addEventListener('click',open)
  area.addEventListener('click',event=>{
    const button=event.target.closest('button')
    if(!event.isTrusted||!button||button.hidden||button.disabled||!area.contains(button)||area.hidden)return
    if(!valid())return refresh()
    const key=button.dataset.cw
    if(discarding){
      if(key==='keep')keep()
      if(key==='discard')end(closing)
      return
    }
    if(key==='back'||key==='cancel')return dismiss()
    if(phase==='intro'&&key==='start')return start()
    if(phase==='recording'&&key==='pause')return pause()
    if(phase==='paused'&&key==='resume')return resume()
    if(watching()&&key==='finish'&&steps.length)return review()
    if(phase!=='review')return
    if(key==='more')resume()
    else if(key==='undo')undo()
    else if(key==='create')create()
    else if(button.dataset.remove)remove(Number(button.dataset.remove))
  })
  return {
    entry,area,receive,refresh,dismiss,reset,
    get active(){return showing()},
    get explaining(){return phase==='intro'},
    capabilities(values,nonce){
      const changed=coworkSession!==nonce
      supported=Array.isArray(values)&&values.includes('cowork-recording-v1')&&
        typeof nonce==='string'&&/^[a-f0-9]{32}$/.test(nonce)
      coworkSession=supported?nonce:null
      if(changed)owner=null
      refresh()
    },
  }
}
