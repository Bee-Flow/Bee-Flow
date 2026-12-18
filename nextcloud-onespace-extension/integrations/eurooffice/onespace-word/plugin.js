// SPDX-License-Identifier: AGPL-3.0-or-later
import {hosts} from './hosts.js'
import {parseAction,safeText} from './operations.js'
import {snapshot} from './document.js'
import {inspectDocument} from './inspect.js'
import {applyInEditor} from './edits.js'

const guid='asc.{F75CA750-BD24-4E51-A216-073451B3640C}'
const origin=location.origin
const changes=['asc_onBeforeApplyChanges','asc_onBeforeUndoRedo','asc_onBeforeUndoRedoInCollaboration']

function install(){
  if(top===parent||parent===window||parent.location.origin!==origin||
    !parent.location.pathname.endsWith('/web-apps/apps/documenteditor/main/index.html'))return
  const editor=()=>parent.Asc?.editor
  const api=()=>parent.AscBuilder?.Word?.Api
  let ready=false,session,uncertain=false
  const current=s=>session===s&&!document.hidden&&editor()===s.editor&&
    s.editor.documentTitle===s.name&&s.editor.getLogicDocument()===s.model
  function disconnect(){
    if(!session)return
    clearTimeout(session.timer)
    for(const name of changes)session.editor.asc_unregisterCallback(name,session.invalidate)
    session.port.close()
    session=null
  }
  function read(s){
    try{
      if(!current(s))return null
      const data=snapshot(s.editor,api())
      if(!data){s.invalidate();return null}
      const {state,anchor}=data
      state.canEdit=state.canEdit&&s.editable&&!uncertain
      const key=JSON.stringify([state,anchor])
      if(key!==s.key){
        s.key=key
        s.last=''
        s.result=[]
        s.revision++
      }
      return {...state,revision:s.revision,last:s.last,result:s.result}
    }catch{s.invalidate();return null}
  }
  function publish(s,reply){
    if(session===s)s.port.postMessage({type:'state',state:read(s),...reply})
  }
  function action(s,data){
    const {id,kind,input,revision}=data
    const before=read(s)
    if(!before?.canEdit||before.revision!==revision||id<=s.id||s.editor.pluginsManager?.queueCommands?.length)return false
    s.id=id
    const edit=parseAction(kind,input)
    if(!edit||edit.kind==='selection'&&before.partial)return false
    if(edit.kind==='inspect'){
      const result=inspectDocument(api().GetDocument(),edit)
      if(!result||read(s)?.revision!==revision)return false
      s.last=''
      s.result=result
    }else{
      let ref
      try{ref=applyInEditor(s.editor,api(),edit,before.ref,()=>current(s)&&s.editable&&s.key!==null)}
      catch{uncertain=true;return false}
      if(!ref||!read(s))return false
      s.last=ref
      s.result=[]
    }
    s.revision++
    return true
  }
  function onConnect(event){
    if(!ready||!event.isTrusted||event.source!==top||!hosts.includes(event.origin)||
      event.data?.type!=='onespace:word:connect'||event.data.version!==1||event.ports.length!==1)return
    const {name,editable}=event.data
    const instance=editor(),model=instance?.getLogicDocument?.()
    if(!model||!api()||document.hidden||typeof editable!=='boolean'||!safeText(name,200)||
      typeof instance.asc_registerCallback!=='function'||typeof instance.asc_unregisterCallback!=='function'||
      !/^.{1,195}\.docx$/i.test(name)||name!==instance.documentTitle)return
    disconnect()
    const s=session={name,editable,model,editor:instance,port:event.ports[0],revision:0,id:0}
    // Applied coauthor changes do not always appear in local undo history.
    // Drop the old binding even when the cursor remains in the same block.
    s.invalidate=()=>{s.key=null;s.last='';s.result=[]}
    for(const eventName of changes)instance.asc_registerCallback(eventName,s.invalidate)
    function renew(){
      clearTimeout(s.timer)
      s.timer=setTimeout(()=>{if(session===s)disconnect()},30000)
    }
    s.port.onmessage=({data})=>{
      if(session!==s)return
      if(!current(s)||data?.type==='close')return disconnect()
      renew()
      if(data?.type==='view')publish(s)
      if(data?.type==='action'&&Number.isSafeInteger(data.id)){
        let ok=false
        try{ok=action(s,data)}catch{}
        publish(s,{id:data.id,ok})
      }
    }
    renew()
    publish(s)
  }
  addEventListener('message',event=>{
    if(!event.isTrusted||event.origin!==origin||event.source!==parent||typeof event.data!=='string')return
    let data
    try{data=JSON.parse(event.data)}catch{return}
    if(data?.guid===guid&&data.type==='init'&&data.editorType==='word')ready=true
  })
  parent.addEventListener('message',onConnect)
  addEventListener('pagehide',()=>{
    parent.removeEventListener('message',onConnect)
    disconnect()
  },{once:true})
  parent.postMessage(JSON.stringify({guid,type:'initialize_internal'}),origin)
}
install()
