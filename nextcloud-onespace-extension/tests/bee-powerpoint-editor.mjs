// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {snapshot,objectAt} from '../integrations/eurooffice/onespace-powerpoint/presentation.js'
import {inspect} from '../integrations/eurooffice/onespace-powerpoint/inspect.js'
import {execute} from '../integrations/eurooffice/onespace-powerpoint/edits.js'

const yes=()=>true,no=()=>false,noop=()=>{}
const lock=()=>({Lock:{Is_Locked:no}})
const common={changestype_Drawing_Props:1,changestype_SlideBg:2,changestype_AddShape:3}

function shape(slide,text){
  const tree=slide.Slide.cSld.spTree,controller=slide.Slide.graphicObjects
  const raw={...lock(),Id:slide.Slide.Id+'-'+tree.length,parent:slide.Slide,canEdit:yes,canSelect:yes,canEditText:yes,
    getNoMove:no,getNoResize:no,getNoChangeAspect:no,getDocContent:yes,getUniNvProps:()=>({cNvPr:{}})}
  const model={Pr:{},State:{ContentPos:0},Selection:{Use:false},IsMathRun:no,Get_CompiledPr:()=>({}),
    GetReviewType:()=>0,get Content(){return Array.from(text,char=>({IsText:yes,GetCodePoint:()=>char.codePointAt(0)}))}}
  const run={Run:model,GetClassType:()=>'run',GetText:()=>text,ClearContent:()=>{text=''},AddText:v=>{text+=v},
    GetBold:no,GetItalic:no,GetFontSize:()=>40}
  const para={Paragraph:{},GetClassType:()=>'paragraph',GetElementsCount:()=>1,GetElement:()=>run,GetJc:()=>'left'}
  const content={Document:{Selection:{Use:false},CurPos:{ContentPos:0}},GetElementsCount:()=>1,GetElement:()=>para}
  content.Document.GetContentPosition=(_,start)=>[
    {Class:content.Document,Position:0},{Class:para.Paragraph,Position:0},
    {Class:model,Position:start?model.Selection.StartPos:model.Selection.EndPos},
  ]
  content.Document.EnterText=value=>{
    text=text.slice(0,model.Selection.StartPos)+value+text.slice(model.Selection.EndPos)
    controller.selection={}
    return true
  }
  const d={Drawing:raw,GetClassType:()=>'shape',GetContent:()=>content,
    GetPosX:()=>10,GetPosY:()=>10,GetWidth:()=>75,GetHeight:()=>25,GetRotation:()=>0,
    Select(){controller.selectedObjects=[raw];return true}}
  raw.api=d
  tree.push(raw)
  return {raw,d,model,run,content,para,get:()=>text,set:value=>{text=value}}
}

function deck(count=3){
  let index=0,checkpoint,rollbacks=0,finalized=0
  const sheet=i=>({
    Slide:{...lock(),Id:'slide'+i,deleteLock:lock(),backgroundLock:lock(),cSld:{spTree:[]},
      graphicObjects:{selectedObjects:[],selection:{}}},
    GetVisible:yes,GetWidth:()=>100,GetHeight:()=>100,
  })
  const slides=Array.from({length:count},(_,i)=>sheet(i)),slide=slides[0]
  const first=shape(slide,'test test')
  const history={Index:-1,Points:[],CanAddChanges:yes,SavePointIndex(){checkpoint=first.get()},
    UndoToPointIndex(){rollbacks++;first.set(checkpoint)},ClearPointIndex:noop}
  const model={...lock(),GetSelectedSlides:()=>[index],CanEdit:yes,IsFocusOnNotes:no,
    CollaborativeEditing:{Get_GlobalLock:no},History:history,Document_Is_SelectionLocked:no,
    Recalculate:noop,SetSelectionState:noop,RemoveSelection(){
      const c=slides[index].Slide.graphicObjects
      c.selectedObjects=[];c.selection={}
    }}
  const editor=model.Api={documentTitle:'presentatie.pptx',getLogicDocument:()=>model,
    isNormalMode:yes,isGroupActions:no,canEdit:yes,isLongAction:no,getCurrentPage:()=>index,GetCurrentVisiblePage:()=>index,
    goToPage:n=>{index=n},asc_GetSelectedText:()=>'test',
    canRunBuilderScript(){history.Points[++history.Index]={Items:[]};return true},
    _onEndBuilderScript(){finalized++;return true}}
  const presentation={Presentation:model,GetCurSlideIndex:()=>index,GetSlidesCount:()=>count,
    GetCurrentSlide:()=>slides[index],GetSlideByIndex:i=>slides[i]}
  const builder={Slide:{Api:{GetPresentation:()=>presentation}},GetApiDrawing:r=>r.api}
  const read=()=>snapshot(editor,builder)
  const highlight=(a,b)=>{
    first.d.Select()
    slide.Slide.graphicObjects.selection.textSelection=first.raw
    first.content.Document.Selection={Use:true,StartPos:0,EndPos:0}
    first.model.Selection={Use:true,StartPos:a,EndPos:b}
  }
  return {editor,builder,first,model,slide,slides,read,highlight,stats:()=>({rollbacks,finalized})}
}

test('Current view and deeper inspection exclude hidden, linked, protected and off-slide content',()=>{
  const {editor,builder,first,model,slide,slides,read}=deck()
  const blocked=[
    s=>{s.raw.getUniNvProps=()=>({cNvPr:{isHidden:true}})},
    s=>{s.raw.getUniNvProps=()=>({cNvPr:{hlinkClick:{}}})},
    s=>{s.raw.Lock.Is_Locked=yes},s=>{s.raw.canEditText=no},s=>{s.raw.getNoTextEdit=yes},
    s=>{s.d.GetPosX=()=>102},s=>{s.model.Pr.Vanish=true},s=>{s.model.Pr.Unifill={transparent:0}},
    s=>{s.model.Get_CompiledPr=()=>({Vanish:true})},s=>{s.model.GetFieldType=()=> 'comment'},
    s=>{s.model.GetReviewType=()=>2},s=>{s.raw.getNoMove=yes;s.raw.getNoResize=yes},
  ]
  for(const tweak of blocked)tweak(shape(slide,'Excluded'))
  shape(slide,'https://invalid.example')
  shape(slide,'Toegestaan')
  shape(slides[1],'Excluded');slides[1].GetVisible=no
  shape(slides[2],'Excluded');slides[2].Slide.deleteLock.Lock.Is_Locked=yes
  const {state,context}=read()
  assert.equal(state.partial,true)
  assert.equal(state.values.length,2)
  assert.match(state.values[1],/^S1\.15 .*Toegestaan$/)
  assert.equal(objectAt(builder,slide,2),null)
  assert.equal(inspect(context,{mode:'text',slide:2}),null)
  assert.equal(inspect(context,{mode:'text',object:2}),null)
  for(const mode of ['slides','objects','find','text']){
    const lines=inspect(context,{mode,query:'Excluded'})
    assert(!JSON.stringify(lines).includes('Excluded'))
  }
  assert.equal(snapshot(editor,builder,false).state.canEdit,false)
  for(const [object,k,invalid] of [[editor,'canEdit',no],[editor,'isFinal',yes],[editor,'isLongAction',yes],
    [model,'IsFocusOnNotes',yes],[model,'GetSelectedSlides',()=>[0,1]],[model.CollaborativeEditing,'Get_GlobalLock',yes],
    [model.Lock,'Is_Locked',yes],[slide.Slide.deleteLock.Lock,'Is_Locked',yes],[slide,'GetVisible',no]]){
    const original=object[k];object[k]=invalid
    assert.equal(read().state.canEdit,false,k)
    assert.equal(read().state.values.length,0,k)
    object[k]=original
  }
  first.d.Select()
  first.raw.Lock.Is_Locked=yes
  assert.equal(read().state.canEdit,false)
})

test('Bounded pagination finds the last visible slide without walking the entire deck on refresh',()=>{
  const {slides,read}=deck(244)
  for(let i=1;i<slides.length;i++)shape(slides[i],'Onderdeel '+i)
  let visited=0
  const {context}=read()
  context.presentation.GetSlideByIndex=i=>{visited++;return slides[i]}
  const list=inspect(context,{mode:'slides'})
  assert.equal(list.at(-1),'next start=22')
  assert(visited<=22)
  assert.deepEqual(inspect(context,{mode:'find',query:'Onderdeel 243'}),['next start=129'])
  assert.deepEqual(inspect(context,{mode:'find',query:'Onderdeel 243',start:129}),['S244.1 = Onderdeel 243'])
  for(let i=0;i<30;i++)shape(slides[0],'Tekst '.repeat(60))
  const state=read().state
  assert(state.partial&&state.values.length<=18&&state.values.every(s=>s.length<=180))
  const result=inspect(context,{mode:'objects'})
  assert(result.length<=22&&result.every(s=>s.length<=360)&&result.join('\n').length<=4200)
  assert.match(result.at(-1),/^next start=/)
})

test('One native transaction checks the target before writing and rolls back failed readback',()=>{
  const edit={kind:'text',object:1,text:'Gewijzigd'}
  for(const invalidate of [
    d=>{d.model.Document_Is_SelectionLocked=yes},
    d=>{d.first.raw.Lock.Is_Locked=yes},
    d=>{d.editor.pluginsManager={queueCommands:['pending']}},
    d=>{d.model.History.TurnOffHistory=1},
  ]){
    const d=deck(),view=d.read().context
    invalidate(d)
    assert.equal(execute(view,edit,common,yes),null)
    assert.equal(d.first.get(),'test test')
    assert.deepEqual(d.stats(),{rollbacks:0,finalized:0})
  }
  const d=deck()
  let passes=0
  assert.equal(execute(d.read().context,edit,common,()=>++passes!==3),null)
  assert.equal(d.first.get(),'test test')
  const original=d.first.run.AddText
  d.first.run.AddText=()=>d.first.set('Did not stick')
  assert.equal(execute(d.read().context,edit,common,yes),null)
  assert.equal(d.first.get(),'test test')
  assert.deepEqual(d.stats(),{rollbacks:1,finalized:2})
  d.first.run.AddText=original
  assert.equal(execute(d.read().context,edit,common,yes),'S1.1')
  assert.equal(d.first.get(),'Gewijzigd')
  assert.equal(d.read().state.ref,'S1.1')
  assert.deepEqual(d.stats(),{rollbacks:1,finalized:3})
})

test('Private channel validates the editor, host, session, caret, revision and replay protection',async t=>{
  const d=deck()
  const config=JSON.parse(readFileSync(new URL('../integrations/eurooffice/onespace-powerpoint/config.json',import.meta.url)))
  const origin='http://localhost:9981',top={},events={},doc={hidden:false}
  const parent={location:{origin,pathname:'/web-apps/apps/presentationeditor/main/index.html'},
    Asc:{editor:d.editor},AscBuilder:d.builder,AscCommon:common,
    addEventListener:(type,fn)=>{events.connect=fn},removeEventListener:noop,
    postMessage:(value,target)=>{assert.equal(target,origin);assert.equal(JSON.parse(value).guid,config.guid)}}
  const globals={document:doc,window:{},location:{origin},parent,top,addEventListener:(name,fn)=>{events[name]=fn}}
  const old=Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis,globals)
  t.after(()=>{
    events.pagehide?.()
    for(const k of Object.keys(globals)){
      if(old[k])Object.defineProperty(globalThis,k,old[k])
      else delete globalThis[k]
    }
  })
  await import('../integrations/eurooffice/onespace-powerpoint/plugin.js')
  const connect=(changes={},params={})=>{
    const port={replies:[],close(){this.closed=true},postMessage(msg){this.replies.push(msg)}}
    const data={type:'onespace:powerpoint:connect',version:1,name:d.editor.documentTitle,editable:true,...params}
    events.connect({source:top,isTrusted:true,origin:'http://localhost:8081',ports:[port],data,...changes})
    return port
  }
  const init={guid:config.guid,type:'init',editorType:'slide'}
  assert(!connect().onmessage)
  events.message({source:parent,origin,isTrusted:true,data:JSON.stringify(init)})
  for(const change of [{source:{}},{origin:'http://localhost:8082'},{isTrusted:false},{ports:[]}]){
    assert(!connect(change).onmessage)
  }
  for(const change of [{name:'ander.pptx'},{version:2},{editable:'true'}])assert(!connect({},change).onmessage)
  const oldPort=connect({},{editable:false})
  assert.equal(oldPort.replies[0].state.canEdit,false)
  d.highlight(0,4)
  const port=connect()
  assert(oldPort.closed)
  const action=(id,revision)=>{
    port.onmessage({data:{type:'action',id,revision,kind:'selection',input:'{"text":"woord"}'}})
    return port.replies.at(-1)
  }
  d.highlight(5,9)
  const stale=action(1,port.replies[0].state.revision)
  assert.equal(stale.ok,false)
  assert.equal(d.first.get(),'test test')
  const saved=action(2,stale.state.revision)
  assert.equal(saved.ok,true)
  assert.equal(saved.state.last,'S1.1')
  assert.equal(d.first.get(),'test woord')
  d.highlight(0,4)
  port.onmessage({data:{type:'view'}})
  assert.equal(action(2,port.replies.at(-1).state.revision).ok,false)
  assert.equal(d.first.get(),'test woord')
  d.editor.getLogicDocument=()=>({})
  port.onmessage({data:{type:'view'}})
  assert(port.closed)
})

test('Selection paths count Unicode code points and recognize the final paragraph mark',()=>{
  const d=deck(),{first}=d
  first.set('A🍎B')
  first.run.GetText=()=>assert.fail('The editor truncates non-BMP characters in GetText')
  d.highlight(1,2)
  d.editor.asc_GetSelectedText=()=>'🍎'
  assert.deepEqual(d.read().context.range,{start:1,end:3,text:'🍎'})
  const doc=first.content.Document
  const path=doc.GetContentPosition,mark={}
  first.para.Paragraph.GetParaEndRun=()=>mark
  d.highlight(0,3)
  doc.GetContentPosition=(use,start)=>start?path(use,start):[
    {Class:doc,Position:0},{Class:first.para.Paragraph,Position:1},{Class:mark,Position:1},
  ]
  d.editor.asc_GetSelectedText=()=>'A🍎B\r\n'
  assert.deepEqual(d.read().context.range,{start:0,end:4,text:'A🍎B'})
  first.para.Paragraph.GetParaEndRun=()=>({})
  assert.equal(d.read().state.canEdit,false)
})

test('A selection in a table is tied to one current, visible and unmerged cell',()=>{
  const d=deck(),{first}=d,controller=d.slide.Slide.graphicObjects
  const model={Row:{Index:0},Index:0,Content:first.content.Document,Get_GridSpan:()=>1,GetVMerge:()=>1}
  const cell={Cell:model,GetContent:()=>first.content}
  const table=first.d.Table={Content:[{Content:[model]}],CurCell:model,Selection:{Use:false,Type:1}}
  first.d.GetClassType=()=>'table'
  first.d.GetRow=()=>({GetCell:()=>cell})
  first.raw.isTable=yes
  controller.getTargetDocContent=()=>model.Content
  d.highlight(5,9)
  const {context,state}=d.read()
  assert(state.values.includes('S1.1 R1C1 = test test'))
  assert.deepEqual(context.range,{start:5,end:9,text:'test'})
  table.Selection={Use:true,Type:0}
  assert.equal(d.read().state.canEdit,false)
  table.Selection.Use=false
  model.Get_GridSpan=()=>2
  assert.equal(d.read().state.canEdit,false)
  assert.equal(d.read().state.values.length,0)
})
