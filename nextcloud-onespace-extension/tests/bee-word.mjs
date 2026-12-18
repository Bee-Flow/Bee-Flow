// SPDX-License-Identifier: AGPL-3.0-or-later
// node --test tests/bee-word*.mjs
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseAction,safeText} from '../integrations/eurooffice/onespace-word/operations.js'
import {paragraph,offsets,snapshot} from '../integrations/eurooffice/onespace-word/document.js'
import {inspectDocument} from '../integrations/eurooffice/onespace-word/inspect.js'
import {applyInEditor} from '../integrations/eurooffice/onespace-word/edits.js'

const parse=(kind,payload)=>parseAction(kind,JSON.stringify(payload))

test('Word accepts bounded data for a fixed set of local document operations',()=>{
  const examples={
    inspect:{mode:'find',query:'Utrecht'},select:{ref:'P3',find:'woord'},selection:{text:'herzien'},
    replace:{ref:'P1',find:'oud',text:'nieuw',all:true},write:{ref:'P3',text:'Bijgewerkt.'},
    insert:{after:'T4',text:'Toelichting'},append:{text:'Slot',style:'Heading 1'},
    style:{ref:'P1',through:'P100',style:'Heading 9'},
    format:{ref:'P1',bold:true,italic:false,underline:true,color:'#1234ab',fontSize:12,align:'justify'},
    list:{after:'P1',type:'number',items:['Eén','Twee']},table:{after:'P9',rows:[['Stad','Aantal'],['Utrecht',3]]},
    cells:{ref:'T4',row:1,column:2,rows:[[''],[0]]},
  }
  for(const [kind,input] of Object.entries(examples)){
    assert.equal(parse(kind,input)?.kind,kind)
    assert.equal(parse(kind,{...input,command:'GetDocument'}),null)
    assert.equal(parseAction(kind,'{"__proto__":{},"ref":"P1","text":"ok"}'),null)
  }
  assert.deepEqual(parse('cells',examples.cells).rows,[[''],['0']])
  assert.equal(parse('inspect',{mode:'read',offset:34}).limit,1)
  assert.equal(parse('inspect',{mode:'table',ref:'T10',limit:20}).start,1)
  assert.equal(parse('select',{ref:'T1'}).ref,'T1')
})

test('Word rejects foreign references, unsafe strings including escaped JSON, and invalid dimensions',()=>{
  for(const s of ['javascript:x','ftp://bad','file:/x','//host','\\\\host','<script>','person@example.test',
    'www.example.test','geheim\nregel','wachtwoord: x','token','a'.repeat(48),'\u202eRTL','ｈｔｔｐｓ：／／host']){
    assert.equal(safeText(s),false)
    assert.equal(parse('selection',{text:s}),null)
    assert.equal(parse('table',{rows:[[s]]}),null)
  }
  assert.equal(parseAction('append','{"text":"h\\u0074tps:\\u002f\\u002fhost"}'),null)
  for(const value of [null,12,'null','[]','{}','{',' '.repeat(501)])assert.equal(parseAction('write',value),null)
  for(const ref of ['T1','P0','P01','P10000000','A1','1','p1','P1:P2',{},['P3']]){
    assert.equal(parse('write',{ref,text:'test'}),null)
  }
  for(const [kind,data] of [
    ['run',{command:'GetDocument'}],['select',{ref:'T3',find:'a'}],['selection',{text:' '}],
    ['replace',{ref:'P3',find:'',text:'a'}],['insert',{text:'a'}],['append',{text:'a',after:'P3'}],
    ['style',{ref:'P1',through:'P101',style:'Normal'}],['style',{ref:'P3',through:'P2',style:'Normal'}],
    ['style',{ref:'P1',style:'Heading 10'}],['format',{ref:'P1',align:'top'}],['format',{ref:'P3',fontSize:73}],
    ['format',{ref:'P1',through:'P2',find:'needle',bold:true}],['format',{ref:'P1',color:'#red'}],
    ['format',{ref:'P1',bold:'yes'}],['format',{ref:'P1'}],['list',{type:'bullet',items:[]}],
    ['cells',{ref:'T1',row:0,column:1,rows:[[1]]}],['table',{rows:[[1,2],[3]]}],
    ['table',{rows:[Array(13).fill('a')]}],['table',{rows:Array(20).fill(Array(6).fill(1))}],
    ['table',{rows:[[{text:'hi'}]]}],['inspect',{mode:'find'}],['inspect',{mode:'outline',limit:21}],
    ['inspect',{mode:'read',start:0}],['inspect',{mode:'table',ref:'P3'}],
    ['inspect',{mode:'find',query:'a',offset:10}],['inspect',{mode:'read',offset:10,limit:2}],
  ])assert.equal(parse(kind,data),null,kind)
})

// A minimal Word model using native scalar positions and separate runs.
const common=()=>({GetReviewType:()=>0,Lock:{Is_Locked:()=>false}})
const chars=text=>Array.from(text,char=>({IsText:()=>true,GetCodePoint:()=>char.codePointAt(0)}))
function part(text){
  const properties={Vanish:false,FontSize:12}
  const run={...common(),Content:chars(text),Pr:{},IsMathRun:()=>false,Get_CompiledPr:()=>properties,
    Remove_FromContent(i,n){this.Content.splice(i,n)},AddText(s,i){this.Content.splice(i,0,...chars(s))}}
  return {GetClassType:()=>'run',Run:run}
}
function para(...values){
  const parts=values.map(part)
  const mark=part('').Run
  let style='Normal',align='left'
  const item={
    Paragraph:{...common(),GetParaEndRun:()=>mark},
    GetClassType:()=>'paragraph',GetElementsCount:()=>parts.length,GetElement:i=>parts[i],
    AddText:s=>parts.push(part(s)),
    GetNumbering:()=>null,GetJc:()=>align,SetJc:a=>{align=a},
    GetStyle:()=>({GetName:()=>style}),SetStyle:s=>{style=s.GetName()},
    SetBold:b=>{for(const r of parts)r.Run.Get_CompiledPr().Bold=b},
  }
  return item
}
function table(rows){
  const cells=rows.map(row=>row.map(text=>para(text)))
  return {
    GetClassType:()=>'table',Table:{...common(),GetVMergeCount:()=>1},cells,
    GetRowsCount:()=>cells.length,
    GetRow:r=>({Row:common(),GetCellsCount:()=>cells[r].length,GetCell:c=>({
      Cell:{Get_GridSpan:()=>1,GetVMerge:()=>1},GetContent:()=>({GetElementsCount:()=>1,GetElement:()=>cells[r][c]}),
    })}),
  }
}
function fixture(){
  const blocks=[para('Woord bij woord'),para('Een ','mooie',' dag'),table([['Naam','Aantal'],['Peer','3']]),
    para('Onzichtbaar'),para('https:','//irrelevant'),para('Openbaar'),para('Laatste')]
  blocks[0].SetStyle({GetName:()=>'Heading 1'})
  blocks[3].GetElement(0).Run.Get_CompiledPr().Vanish=true
  const settings={DocumentProtection:{}}
  const history={Index:-1,Points:[],CanAddChanges:()=>true}
  const selection={Use:false,Flag:0,StartPos:0,EndPos:0}
  const model={
    GetDocPosType:()=>0,IsTrackRevisions:()=>false,GetDocumentSettings:()=>settings,
    History:history,CurPos:{ContentPos:0},Selection:selection,CollaborativeEditing:{Get_GlobalLock:()=>false},
    IsActionStarted:()=>model.started,IsPostActionLockCheck:()=>true,
    CancelAction:()=>{model.cancelled=true},GetSelectedText:()=>selection.text,
    GetContentPosition:(use,start)=>{
      const i=model.CurPos.ContentPos, item=blocks[i]
      return [{Class:model,Position:i},{Class:item.Paragraph,Position:0},
        {Class:item.GetElement?.(0).Run,Position:use?start?selection.left:selection.right:0}]
    },
  }
  const doc={Document:model,GetElementsCount:()=>blocks.length,GetElement:i=>blocks[i],
    GetStyle:name=>({GetName:()=>name}),RemoveSelection:()=>{selection.Use=false}}
  const api={GetDocument:()=>doc}
  const editor=model.Api={
    getLogicDocument:()=>model,canEdit:()=>true,isFinal:()=>false,isLongAction:()=>false,
    canRunBuilderScript(){model.started=true;model.transactions=(model.transactions||0)+1;return true},
    _onEndBuilderScript(){model.started=false;return !model.cancelled},
  }
  return {doc,model,editor,blocks,selection,settings,history,
    view:()=>snapshot(editor,api),
    inspect:input=>inspectDocument(doc,parse('inspect',input)),
    apply:(kind,input,live=true)=>applyInEditor(editor,api,parse(kind,input),'P1',()=>live),
  }
}

test('Word maps Unicode code points across run boundaries and never reads a hidden or complex run',()=>{
  const p=para('A👋','bc','','de')
  const data=paragraph(p)
  assert.equal(data.text,'A👋bcde')
  assert.deepEqual(offsets(data,1,6),[1,8])
  assert.deepEqual(offsets(data,3,5),[3,5])
  p.GetElement(1).Run.Pr.Vanish=true
  assert.equal(paragraph(p),null)
  p.GetElement(1).Run.Pr.Vanish=false
  p.GetElement(1).GetClassType=()=>'hyperlink'
  assert.equal(paragraph(p),null)
  const tracked=para('deleted')
  tracked.GetElement(0).Run.GetReviewType=()=>2
  assert.equal(paragraph(tracked),null)
  assert.equal(paragraph(para('https:','//example.test')),null)
})

test('Word shares just the selected text and detects cursor, history, protection and permission changes',()=>{
  const {view,selection,settings,editor,model,history}=fixture()
  const original=view()
  assert.deepEqual(original.state.values,['P1 [Heading 1]'])
  assert(!JSON.stringify(original.state).includes('woord'))
  Object.assign(selection,{Use:true,left:0,right:5,text:'Woord'})
  const selected=view()
  assert.equal(selected.state.values.at(-1),'P1 = Woord')
  assert.notDeepEqual(selected.anchor,original.anchor)
  history.Points.push({Items:[{}]})
  history.Index++
  assert.notDeepEqual(view().anchor,selected.anchor)
  const saved=view().anchor
  history.Points[0].Items.unshift({})
  assert.deepEqual(view().anchor,saved)
  selection.EndPos=1
  assert.equal(view().state.canEdit,false)
  assert.deepEqual(view().state.values,[])
  selection.EndPos=0
  settings.DocumentProtection.enforcement=true
  assert.equal(view().state.canEdit,false)
  assert.deepEqual(view().state.values,[])
  settings.DocumentProtection.enforcement=false
  editor.isViewMode=true
  assert.equal(view().state.canEdit,false)
  editor.isViewMode=false
  model.GetDocPosType=()=>1
  assert.equal(view(),null)
})

test('Word finds and pages visible blocks without losing the physical numbers of skipped content',()=>{
  const {blocks,inspect,model}=fixture()
  const page=inspect({mode:'read',limit:20}).join(' ')
  assert.match(page,/P1 .*P2 .*T3 .*P6 .*P7 /)
  assert.doesNotMatch(page,/Onzichtbaar|irrelevant|P4 |P5 /)
  assert.deepEqual(inspect({mode:'outline'}),['P1 [Heading 1, 12pt] = Woord bij woord','T3 [2 × 2]'])
  assert.match(inspect({mode:'find',query:'MOOIE DAG'})[0],/^P2 /)
  assert.deepEqual(inspect({mode:'find',query:'onzichtbaar'}),['0 results'])
  assert.deepEqual(inspect({mode:'table',ref:'T3',start:2}),['T3 R2 = Peer | 3'])
  blocks[2].cells[1][0].GetElement(0).Run.Pr.Vanish=true
  assert.deepEqual(inspect({mode:'table',ref:'T3',start:2}),['T3 R2 = […] | 3'])
  assert.equal(model.transactions,undefined)
  assert.equal(model.CurPos.ContentPos,0)
})

test('Word can resume long paragraphs at an exact Unicode offset without exposing extra data',()=>{
  const {blocks,inspect}=fixture()
  const text='Één 😀 twee drie '.repeat(600)
  blocks[5]=para(text)
  let offset=0,result=''
  do{
    const rows=inspect({mode:'read',start:6,offset})
    assert(rows.length<=22&&rows.every(s=>s.length<=360)&&rows.join('').length<=4200)
    const next=rows.pop()
    result+=rows.map(s=>s.split(' = ')[1]).join('')
    offset=Number(next.match(/offset=(\d+)/)?.[1]||0)
    if(offset)assert.equal(offset,Array.from(result).length)
  }while(offset)
  assert.equal(result,text)
  assert.equal(inspect({mode:'read',start:4,offset:1}),null)
  assert.equal(inspect({mode:'read',start:1,offset:200}),null)
})

test('Word bounds a document-wide search and resumes at the first unscanned block',()=>{
  const {doc,inspect}=fixture()
  const ordinary=para('Gewone alinea'),last=para('Laatste doel')
  let max=0
  doc.GetElementsCount=()=>10001
  doc.GetElement=i=>{max=Math.max(max,i);return i===10000?last:ordinary}
  const request={mode:'find',query:'doel'}
  assert.deepEqual(inspect(request),['0 results','next start=10001'])
  assert.equal(max,9999)
  assert.deepEqual(inspect({...request,start:10001}),['P10001 [Normal, 12pt] = Laatste doel'])
})

test('Word keeps unrelated text selected when editing another block and refuses ambiguous matches',()=>{
  const {apply,selection,blocks}=fixture()
  Object.assign(selection,{Use:true,left:0,right:5,text:'Woord'})
  assert.equal(apply('write',{ref:'P2',text:'Nieuw'}),'P2')
  assert.equal(selection.Use,true)
  assert.equal(apply('selection',{text:'Tekst'}),'P1')
  assert.equal(selection.Use,false)
  assert.equal(paragraph(blocks[0]).text,'Tekst bij woord')
  blocks[1]=para('Een woord en nog een woord.')
  const change={ref:'P2',find:'woord',text:'voorbeeld'}
  assert.equal(apply('replace',change),null)
  assert.equal(apply('replace',{...change,all:true}),'P2')
  assert.equal(paragraph(blocks[1]).text,'Een voorbeeld en nog een voorbeeld.')
})

test('Word performs cross-run replacements and a contiguous style change as single native undo points',()=>{
  const {apply,blocks,model}=fixture()
  assert.equal(apply('replace',{ref:'P2',find:'mooie d',text:'warme d'}),'P2')
  assert.equal(paragraph(blocks[1]).text,'Een warme dag')
  assert.equal(blocks[1].GetElementsCount(),3)
  assert.equal(apply('style',{ref:'P1',through:'P2',style:'Heading 2'}),'P1')
  assert.equal(blocks[1].GetStyle().GetName(),'Heading 2')
  assert.equal(apply('format',{ref:'P6',through:'P7',bold:true,align:'right'}),'P6')
  assert.equal(blocks[6].GetJc(),'right')
  assert.equal(model.transactions,3)
})

test('Word fills a newly generated paragraph mark and refuses a changed selection at transaction start',()=>{
  const {apply,editor,blocks,model}=fixture()
  blocks[6]=para()
  assert.equal(apply('write',{ref:'P7',text:'Na de tabel.'}),'P7')
  assert.equal(paragraph(blocks[6]).text,'Na de tabel.')
  editor.canRunBuilderScript=()=>{model.started=true;model.CurPos.ContentPos=1;return true}
  assert.equal(apply('write',{ref:'P7',text:'Andere positie'}),null)
  assert.equal(model.cancelled,true)
  assert.equal(model.started,false)
  assert.equal(paragraph(blocks[6]).text,'Na de tabel.')
})

test('Word rejects invalid mixed ranges, protected blocks and out-of-bounds cells before the first change',()=>{
  const {apply,blocks,settings,model,editor}=fixture()
  assert.equal(apply('style',{ref:'P1',through:'P3',style:'Title'}),null)
  assert.equal(apply('format',{ref:'P2',through:'P6',bold:true}),null)
  assert.equal(apply('write',{ref:'P4',text:'Changed'}),null)
  assert.equal(apply('write',{ref:'P5',text:'Changed'}),null)
  assert.equal(apply('cells',{ref:'T3',row:2,column:1,rows:[['A','B','C']]}),null)
  assert.equal(apply('selection',{text:'Changed'}),null)
  assert.equal(apply('write',{ref:'P1',text:'Changed'},false),null)
  settings.DocumentProtection.enforcement=true
  assert.equal(apply('write',{ref:'P1',text:'Changed'}),null)
  settings.DocumentProtection.enforcement=false
  editor.isViewMode=true
  assert.equal(apply('write',{ref:'P1',text:'Changed'}),null)
  assert.equal(blocks[0].GetStyle().GetName(),'Heading 1')
  assert.equal(paragraph(blocks[2].cells[1][0]).text,'Peer')
  assert.equal(model.transactions,undefined)
})

test('Word preflights every table cell and rolls back a failed native readback',()=>{
  const {apply,blocks,model}=fixture()
  assert.equal(apply('cells',{ref:'T3',row:2,column:1,rows:[['Appel',9]]}),'T3')
  assert.equal(paragraph(blocks[2].cells[1][1]).text,'9')
  blocks[1].SetStyle=()=>{}
  assert.equal(apply('style',{ref:'P2',style:'Title'}),null)
  assert.equal(model.cancelled,true)
  assert.equal(model.started,false)
})

test('Word plug-in is a nonvisual Word-only system component with no dynamic code or network transport',()=>{
  const read=file=>readFileSync(new URL('../integrations/eurooffice/onespace-word/'+file,import.meta.url),'utf8')
  const {guid,variations:[entry]}=JSON.parse(read('config.json'))
  assert.deepEqual(entry.EditorsSupport,['word'])
  assert.equal(entry.isVisual,false)
  assert.equal(entry.isSystem,true)
  assert(read('plugin.js').includes(guid))
  assert.match(read('index.html'),/default-src 'none'; script-src 'self'/)
  for(const file of ['plugin.js','edits.js','document.js','operations.js','inspect.js']){
    assert.doesNotMatch(read(file),/\b(?:eval|Function|fetch|XMLHttpRequest|WebSocket|callCommand|executeMethod)\s*\(|innerHTML|\.clipboard|\.toString\(\)/)
  }
})

test('Word binds one trusted, short-lived port to the exact editor, file, revision and permissions',async()=>{
  const {editor,doc,model,blocks}=fixture()
  const listeners={},callbacks=new Map()
  const top={},origin='http://localhost:9981'
  editor.documentTitle='proef.docx'
  editor.asc_registerCallback=(name,fn)=>callbacks.set(name,fn)
  editor.asc_unregisterCallback=name=>callbacks.delete(name)
  const parent={
    Asc:{editor},AscBuilder:{Word:{Api:{GetDocument:()=>doc}}},
    location:{origin,pathname:'/web-apps/apps/documenteditor/main/index.html'},
    addEventListener:(type,fn)=>{listeners['parent-'+type]=fn},
    removeEventListener:type=>{delete listeners['parent-'+type]},
    postMessage(data,target){assert.equal(target,origin);listeners.init=JSON.parse(data)},
  }
  const globals={parent,top,window:{},document:{hidden:false},location:{origin},
    addEventListener:(type,fn)=>{listeners[type]=fn}}
  const saved=Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis,globals)
  try{
    await import('../integrations/eurooffice/onespace-word/plugin.js')
    assert.equal(listeners.init.type,'initialize_internal')
    const port={messages:[],postMessage(m){this.messages.push(m)},close(){this.closed=true}}
    const connect={source:top,isTrusted:true,origin:'http://localhost:8081',ports:[port],
      data:{type:'onespace:word:connect',version:1,name:editor.documentTitle,editable:true}}
    const open=overrides=>listeners['parent-message']({...connect,...overrides})
    open()
    assert.equal(port.messages.length,0)
    listeners.message({origin,source:parent,isTrusted:true,
      data:JSON.stringify({type:'init',editorType:'word',guid:listeners.init.guid})})
    for(const override of [{source:{}},{origin:'https://example.invalid'},{isTrusted:false},{ports:[]},
      {ports:[port,port]},{data:{...connect.data,name:'other.docx'}},{data:{...connect.data,version:2}}]){
      open(override)
      assert.equal(port.messages.length,0)
    }
    open()
    const first=port.messages.at(-1).state
    assert.equal(first.canEdit,true)
    assert.equal(callbacks.size,3)
    const send=(id,revision,kind,input)=>{
      port.onmessage({data:{type:'action',id,kind,input:JSON.stringify(input),revision}})
      return port.messages.at(-1)
    }
    const result=send(1,first.revision,'inspect',{mode:'read'})
    assert(result.ok&&result.state.result.length>0)
    const edit={ref:'P2',text:'Nieuw'}
    assert.equal(send(1,result.state.revision,'write',edit).ok,false)
    callbacks.get('asc_onBeforeApplyChanges')()
    const stale=send(2,result.state.revision,'write',edit)
    assert.equal(stale.ok,false)
    assert.deepEqual(stale.state.result,[])
    const success=send(3,stale.state.revision,'write',edit)
    assert.equal(success.ok,true)
    assert.equal(success.state.last,'P2')
    assert.equal(paragraph(blocks[1]).text,'Nieuw')
    const oldPort=port.onmessage
    const readOnly={...port,messages:[],closed:false}
    open({ports:[readOnly],data:{...connect.data,editable:false}})
    assert.equal(port.closed,true)
    assert.equal(readOnly.messages.at(-1).state.canEdit,false)
    oldPort({data:{type:'close'}})
    assert.equal(readOnly.closed,false)
    readOnly.onmessage({data:{type:'action',id:1,kind:'write',input:JSON.stringify(edit),revision:1}})
    assert.equal(readOnly.messages.at(-1).ok,false)
    assert.equal(model.transactions,1)
    editor.documentTitle='ander.docx'
    readOnly.onmessage({data:{type:'view'}})
    assert.equal(readOnly.closed,true)
    assert.equal(callbacks.size,0)
  }finally{
    listeners.pagehide?.()
    for(const name of Object.keys(globals)){
      if(saved[name])Object.defineProperty(globalThis,name,saved[name])
      else delete globalThis[name]
    }
  }
})
