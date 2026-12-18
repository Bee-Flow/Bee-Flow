// SPDX-License-Identifier: AGPL-3.0-or-later
import {hosts} from './hosts.js'
import {prepareEdit} from './edits.js'
import {inspectSheet} from './inspect.js'
import {applyVisual} from './visuals.js'
import {applyInEditor,rowSignature,snapshot,verify} from './workbook.js'
import {rectangle} from './operations.js'

const guid='asc.{0C12AFA3-4714-4390-836F-A59B658D4806}'
const editorOrigin=location.origin
const connect='onespace:excel:connect'
const send=message=>parent.postMessage(JSON.stringify({guid,...message}),editorOrigin)

function install(){
  // A system plug-in belongs to the spreadsheet editor's own origin. Only the
  // top-level OneSpace host may establish a private channel to that editor.
  if(top===parent||parent===window||parent.location.origin!==editorOrigin||
    !parent.location.pathname.endsWith('/web-apps/apps/spreadsheeteditor/main/index.html'))return
  let ready=false,session,pending,unconfirmed=false
  const editor=()=>parent.Asc?.editor
  const api=()=>parent.AscBuilder?.Cell?.Api
  const current=s=>session===s&&!document.hidden&&editor()?.documentTitle===s.name
  function disconnect(){
    if(session){
      clearTimeout(session.timer)
      session.port.close()
      session=null
    }
  }
  function read(s){
    if(!current(s)||!api())return null
    try{
      const data=snapshot(editor(),api())
      if(!data)return null
      data.canEdit=data.canEdit&&s.editable&&!unconfirmed
      const key=JSON.stringify(data)
      if(key!==s.key){
        s.key=key
        s.last=''
        s.result=[]
        s.revision++
      }
      return {...data,revision:s.revision,last:s.last,result:s.result}
    }catch{return null}
  }
  function publish(s,reply){
    if(session!==s)return
    const state=read(s)
    s.port.postMessage({type:'state',state,...reply})
  }
  function finish(ok,attempt=0){
    const job=pending
    if(!job)return
    const {s,id,request}=job
    let verified=false
    try{verified=ok&&current(s)&&!editor().isLongAction()&&verify(api(),request)}catch{}
    // Sheet creation and freeze panes can finish asynchronously after the
    // command callback. Wait for the requested state, never replay the edit.
    if(ok&&!verified&&current(s)&&attempt<30&&
      (editor().isLongAction()||['add','switch','rename','freeze','autofit'].includes(request.edit.kind))){
      setTimeout(()=>{if(pending===job)finish(ok,attempt+1)},70)
      return
    }
    pending=null
    clearTimeout(job.timer)
    if(verified){
      // Rotate the binding even for formatting or an edit outside the current
      // selection. The refreshed screen confirms the target, not a file upload.
      read(s)
      s.last=request.edit.name?api().GetActiveSheet().GetSelection().GetAddress(false,false,'xlA1',false):request.edit.ref
      s.result=[]
      s.revision++
    }
    publish(s,{id,ok:verified})
  }
  function action(s,data){
    const {id,revision,kind,input}=data
    const before=read(s)
    if(pending||!before?.canEdit||revision!==before.revision||editor().pluginsManager?.queueCommands?.length||
      typeof input!=='string'||input.length>500)return publish(s,{id,ok:false})
    if(kind==='inspect'){
      const result=inspectSheet(api(),api().GetActiveSheet(),JSON.parse(input))
      if(!result||read(s)?.revision!==revision)return publish(s,{id,ok:false})
      s.result=result
      s.last=''
      s.revision++
      return publish(s,{id,ok:true})
    }
    const edit=prepareEdit(api(),kind,input,before)
    if(!edit)return publish(s,{id,ok:false})
    const {sheet,index,ref,active}=before
    const request={name:s.name,sheet,index,ref,active,edit}
    // EuroOffice's callCommand wire format. Only our packaged function is
    // executable. Parameters are serialized JSON data, never code from chat.
    const params=JSON.stringify(request).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')
    if(['insert','delete'].includes(edit.kind)){
      // This comparison value never leaves the plug-in, even in the command.
      edit.boundary=rowSignature(api().GetActiveSheet(),edit.start+(edit.kind==='delete'?edit.count:0),rectangle(edit.ref).cols)
    }
    pending={s,id,request,timer:setTimeout(()=>{
      // The editor's command replies have no request ID. Don't let a late
      // reply confirm a later edit or automatically repeat an uncertain edit.
      unconfirmed=true
      finish(false)
    },22000)}
    const visual=edit.kind==='chart'||edit.kind==='conditional'?applyVisual.toString():'null'
    send({type:'command',recalculate:true,data:'('+applyInEditor.toString()+')(Api,'+params+','+visual+');'})
  }
  function onConnect(event){
    if(!ready||!event.isTrusted||event.source!==top||!hosts.includes(event.origin)||
       event.data?.type!==connect||event.data.version!==1||event.ports.length!==1)return
    const {name,editable}=event.data
    if(!editor()||typeof name!=='string'||!/^.{1,195}\.xlsx$/i.test(name)||
       name!==editor().documentTitle||typeof editable!=='boolean'||document.hidden)return
    disconnect()
    const s=session={name,editable,port:event.ports[0],revision:0,key:'',last:''}
    function renew(){
      clearTimeout(s.timer)
      s.timer=setTimeout(()=>{if(session===s)disconnect()},30000)
    }
    s.port.onmessage=({data})=>{
      if(!current(s)||data?.type==='close')return disconnect()
      renew()
      if(data?.type==='view'&&!pending)publish(s)
      if(data?.type==='action'&&Number.isSafeInteger(data.id)){
        try{action(s,data)}catch{publish(s,{id:data.id,ok:false})}
      }
    }
    renew()
    publish(s)
  }
  addEventListener('message',event=>{
    if(!event.isTrusted||event.origin!==editorOrigin||event.source!==parent||typeof event.data!=='string')return
    let data
    try{data=JSON.parse(event.data)}catch{return}
    if(data?.guid!==guid)return
    if(data.type==='init'&&data.editorType==='cell')ready=true
    if(data.type==='onCommandCallback'&&pending)finish(data.commandReturnData===true)
  })
  parent.addEventListener('message',onConnect)
  addEventListener('pagehide',()=>{
    parent.removeEventListener('message',onConnect)
    disconnect()
  },{once:true})
  send({type:'initialize_internal'})
}
install()
