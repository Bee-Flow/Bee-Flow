// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'

// Each port belongs to one open editor and one sharing session. The host
// supplies the app-specific decoder and controls. The iframe can never
// supply executable actions, labels, a destination or a file handle.
export function mountEditor(s,{live,writable,plain},adapter){
  const output=document.createElement('output')
  output.className='wp-editor wp-'+adapter.app
  output.dataset.wpOffice=adapter.app
  const address=document.createElement('strong')
  const description=document.createElement('span')
  output.append(address,description)
  s.container.replaceChildren(output)
  let port,enabled,state,pending,caption='',serial=0,generation=0,lastSeen=0
  const started=performance.now()
  const {signal}=s.listeners
  function ready(){
    return !!(port&&enabled&&state?.canEdit&&!signal.aborted&&writable()&&live()&&
      s.container.firstElementChild===output&&output.textContent===caption)
  }
  function draw(){
    const connected=!!state
    const text=connected?adapter.location(state):adapter.title
    const status=!connected?performance.now()-started<6000?t('Verbinding maken…'):adapter.offline:
      state.busy?adapter.busy:enabled&&state.canEdit?t('Direct bewerken via chat'):t('Alleen lezen')
    if(address.textContent!==text)address.textContent=text
    if(description.textContent!==status)description.textContent=status
    if(output.title!==text)output.title=text
    output.classList.toggle('wp-editor-live',!!(enabled&&state?.canEdit))
    caption=text+status
  }
  function update(data){
    const next=adapter.decode(data,plain)
    if(next?.revision===state?.revision)return
    state=next
    draw()
    s.options.changed?.()
  }
  function release(){
    pending?.finish(false)
    if(port){
      port.postMessage({type:'close'})
      port.close()
      port=null
    }
    update(null)
  }
  function connect(){
    release()
    const channel=new MessageChannel()
    const local=port=channel.port1
    generation++
    enabled=writable()
    lastSeen=performance.now()
    local.onmessage=({data})=>{
      if(port!==local||signal.aborted||data?.type!=='state'||!live())return
      lastSeen=performance.now()
      update(data.state)
      if(pending&&data.id===pending.id)pending.finish(data.ok===true&&!!state)
    }
    // Target exactly the inspected document iframe. Only its installed
    // plug-in receives this one-use port, and only while this panel is shared.
    s.editor.contentWindow.postMessage({type:'onespace:'+adapter.app+':connect',version:1,
      name:s.name,editable:enabled},s.origin,[channel.port2])
  }
  function refresh(){
    if(signal.aborted)return
    if(!live()){release();return}
    if(!pending){
      if(!port||enabled!==writable()||performance.now()-lastSeen>2400)connect()
      else port.postMessage({type:'view'})
    }
    draw()
  }
  async function run(kind,input,binding,abort,visible){
    const valid=()=>!abort?.aborted&&ready()&&!pending&&binding===key()&&visible(output)
    if(!valid()||!plain(input,500))return false
    // Re-check the active Nextcloud file and write permission after the
    // decision, including for previously remembered actions in the chat.
    if(await s.owner.documentAccess?.(s.fileId,s.name,abort)!==true||!valid())return false
    return new Promise(resolve=>{
      const id=++serial
      const cancel=()=>finish(false)
      const timer=setTimeout(cancel,24000)
      function finish(result){
        clearTimeout(timer)
        abort?.removeEventListener('abort',cancel)
        pending=null
        resolve(result)
      }
      pending={id,finish}
      abort?.addEventListener('abort',cancel,{once:true})
      port.postMessage({type:'action',id,revision:state.revision,kind,input})
    })
  }
  const key=()=>[s.key,generation,state?.index,state?.revision].join('/')
  const timer=setInterval(refresh,450)
  signal.addEventListener('abort',()=>{clearInterval(timer);release()},{once:true})
  draw()
  queueMicrotask(refresh)
  return {
    output,ready,refresh,
    page(){return {sections:adapter.sections(state,enabled,description.textContent)}},
    actions({add,visible}){
      if(!ready()||!visible(output))return
      const binding=key()
      for(const [kind,label,summary] of adapter.actions(state)){
        add(output,label,{kind:'fill',mutation:true,binding,
          officeId:state.tools?adapter.prefix+'_'+kind:null,
          operation:JSON.stringify([adapter.app,s.uid,s.fileId,...adapter.grant(state),kind]),
          confirmation:summary+' · '+adapter.target(state),
          run:(value,abort)=>run(kind,value,binding,abort,visible)})
      }
    },
  }
}
