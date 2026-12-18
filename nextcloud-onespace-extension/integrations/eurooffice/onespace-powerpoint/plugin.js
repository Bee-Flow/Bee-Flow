// SPDX-License-Identifier: AGPL-3.0-or-later
import {hosts} from './hosts.js'
import {parseEdit,safeText} from './operations.js'
import {snapshot} from './presentation.js'
import {inspect} from './inspect.js'
import {execute} from './edits.js'

const guid='asc.{3F16C164-5B9A-427B-98AA-2E089424FF1D}'
const origin=location.origin

function install(){
  if(top===parent||parent===window||parent.location.origin!==origin||
    !parent.location.pathname.endsWith('/web-apps/apps/presentationeditor/main/index.html'))return
  let ready=false,session,uncertain=false
  function disconnect(){
    if(!session)return
    clearTimeout(session.timer)
    session.port.close()
    session=null
  }
  const current=s=>session===s&&!document.hidden&&s.editor===parent.Asc?.editor&&
    s.editor.documentTitle===s.name&&s.editor.getLogicDocument()===s.document
  function read(s){
    if(!current(s))return null
    try{
      const data=snapshot(s.editor,parent.AscBuilder,s.editable&&!uncertain)
      if(!data)return null
      const {state,key,context}=data
      const identity=JSON.stringify([state,key])
      if(identity!==s.identity){
        s.identity=identity
        s.last=''
        s.result=[]
        s.revision++
      }
      return {context,state:{...state,revision:s.revision,last:s.last,result:s.result}}
    }catch{return null}
  }
  function publish(s,reply){
    if(session!==s)return
    const state=read(s)?.state??null
    s.port.postMessage({type:'state',state,...reply})
  }
  function action(s,data){
    const {id,revision,kind,input}=data
    const before=read(s)
    if(!before?.state.canEdit||revision!==before.state.revision||id<=s.serial||s.editor.pluginsManager?.queueCommands?.length)return false
    s.serial=id
    const edit=parseEdit(kind,input)
    if(!edit)return false
    const valid=()=>read(s)?.state.revision===revision
    if(kind==='inspect'){
      const result=inspect(before.context,edit)
      if(!result||!valid())return false
      s.result=result
      s.last=''
    }else{
      let last
      try{last=execute(before.context,edit,parent.AscCommon,valid)}catch{uncertain=true;return false}
      if(!last||!read(s)?.state.canEdit)return false
      s.last=last
      s.result=[]
    }
    s.revision++
    return true
  }
  function connect(event){
    if(!ready||!event.isTrusted||event.source!==top||!hosts.includes(event.origin)||
      event.data?.type!=='onespace:powerpoint:connect'||event.data.version!==1||event.ports.length!==1)return
    const {name,editable}=event.data,editor=parent.Asc?.editor
    if(!editor||!safeText(name,200)||!/^.{1,195}\.pptx$/i.test(name)||name!==editor.documentTitle||
      typeof editable!=='boolean'||document.hidden||!editor.getLogicDocument())return
    disconnect()
    const s=session={editor,document:editor.getLogicDocument(),name,editable,port:event.ports[0],revision:0,serial:0}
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
    try{
      const data=JSON.parse(event.data)
      if(data?.guid===guid&&data.type==='init'&&data.editorType==='slide')ready=true
    }catch{}
  })
  parent.addEventListener('message',connect)
  addEventListener('pagehide',()=>{
    parent.removeEventListener('message',connect)
    disconnect()
  },{once:true})
  parent.postMessage(JSON.stringify({guid,type:'initialize_internal'}),origin)
}
install()
