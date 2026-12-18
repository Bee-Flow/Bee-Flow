// SPDX-License-Identifier: AGPL-3.0-or-later
import {safeText} from './operations.js'

export const ref=(index,object)=>'S'+(index+1)+(object?'.'+object:'')
const unlocked=value=>value?.Lock?.Is_Locked()===false
export const available=slide=>!!(slide?.GetVisible()&&unlocked(slide.Slide)&&unlocked(slide.Slide.deleteLock))
export const drawings=slide=>slide.Slide.cSld.spTree
const compact=t=>t.replace(/\s+/gu,' ').trim()
export const clip=(s,n)=>s.length<=n?s:s.slice(0,n-1).replace(/[\uD800-\uDBFF]$/,'')+'…'

export function box(slide,d){
  const w=slide.GetWidth(),h=slide.GetHeight()
  const b={x:100*d.GetPosX()/w,y:100*d.GetPosY()/h,w:100*d.GetWidth()/w,h:100*d.GetHeight()/h}
  return Object.values(b).every(Number.isFinite)&&b.w>0&&b.h>0&&b.x>=-.001&&b.y>=-.001&&
    b.x+b.w<=100.001&&b.y+b.h<=100.001?b:null
}

function hiddenText(pr){
  const fill=pr?.Unifill
  return !!pr?.Vanish||fill?.transparent===0||fill?.fill?.color?.Mods?.Mods?.some(m=>m.name==='alpha'&&m.val===0)
}

// Preserve run boundaries and avoid expanding fields, linked text, nested
// objects or nonliteral content. This reader is also used on table cells.
export function readText(content){
  const count=content.GetElementsCount()
  if(count<1||count>128)return null
  let size=0,total=0
  const lines=[]
  for(let i=0;i<count;i++){
    const para=content.GetElement(i)
    if(para?.GetClassType()!=='paragraph'||para.Paragraph.IsHidden?.()||para.Paragraph.Lock?.Is_Locked()||
      hiddenText(para.Paragraph.TextPr?.Value))return null
    const n=para.GetElementsCount(),runs=[]
    if((total+=n)>512)return null
    for(let j=0;j<n;j++){
      const run=para.GetElement(j)
      if(run?.GetClassType()!=='run'||hiddenText(run.Run.Pr)||run.Run.IsParaEndRun?.()||
        run.Run.IsHidden?.()||run.Run.IsMathRun()||run.Run.GetFieldType||hiddenText(run.Run.Get_CompiledPr(false))||
        run.Run.GetReviewType()!==0||run.Run.Lock?.Is_Locked()||(size+=run.Run.Content.length)>8192)return null
      // ApiRun.GetText truncates supplementary Unicode characters in this
      // editor. The native run stores each full code point.
      let text=''
      for(const token of run.Run.Content){
        if(!token.IsText?.()&&!token.IsSpace?.())return null
        text+=String.fromCodePoint(token.GetCodePoint())
      }
      runs.push({run,text})
    }
    const text=runs.map(r=>r.text).join('')
    if(!safeText(text,8192))return null
    lines.push({para,runs,text})
  }
  return {content,lines,text:lines.map(l=>l.text).join('\n')}
}

function readTable(d){
  const rows=d.Table.Content
  if(!rows.length||rows.length>48||d.Table.Lock?.Is_Locked()||d.Table.IsHidden?.())return null
  const result=[]
  let total=0,size=0
  for(let i=0;i<rows.length;i++){
    const row=d.GetRow(i),values=[]
    if(rows[i].IsHidden?.()||rows[i].Lock?.Is_Locked()||(total+=rows[i].Content.length)>256)return null
    for(let j=0;j<rows[i].Content.length;j++){
      const source=row.GetCell(j),model=source.Cell
      if(model.Get_GridSpan()!==1||model.GetVMerge()!==1||model.IsHidden?.()||model.Lock?.Is_Locked())return null
      const cell=readText(source.GetContent())
      if(!cell||(size+=cell.text.length)>8192)return null
      values.push(cell.text)
    }
    result.push(values)
  }
  return result
}

// Numbers follow the native top-level stacking order. Filtering out a hidden
// element never shifts another element into a previously approved position.
export function objectAt(builder,slide,object){
  if(!available(slide))return null
  const raw=drawings(slide)[object-1]
  if(!raw||raw.bDeleted||raw.group||raw.parent!==slide.Slide||!unlocked(raw)||!raw.canEdit?.()||
    !raw.canSelect?.()||raw.isProtectedText?.()||raw.getNoTextEdit?.()||raw.getNoMove?.()&&raw.getNoResize?.()||
    raw.macro||raw.textLink)return null
  const props=raw.getUniNvProps()?.cNvPr
  if(!props||props.isHidden||props.hlinkClick||props.hlinkHover||props.form)return null
  const d=builder.GetApiDrawing(raw)
  if(!d)return null
  const type=d.GetClassType()
  if(!['shape','chart','table','image'].includes(type))return null
  const bounds=box(slide,d)
  if(!bounds)return null
  const item={object,d,raw,bounds,type,text:''}
  if(type==='shape'){
    // GetContent creates an empty text body on a shape with no text. Always
    // check the underlying body before using it in a read-only operation.
    if(!raw.canEditText())return null
    if(raw.getDocContent()){
      const data=readText(d.GetContent())
      if(!data)return null
      Object.assign(item,data)
    }
  }else if(type==='table'){
    if(!raw.isTable())return null
    item.rows=readTable(d)
    if(!item.rows)return null
    item.text=item.rows.map(row=>row.join(' | ')).join('\n')
  }
  return item
}

// Native offsets count Unicode characters inside runs. Convert to string
// offsets only after checking all three path elements belong to this body.
function position(item,path){
  const [doc,para,run]=path,line=item.lines[doc?.Position]
  if(path.length!==3||!line||doc.Class!==item.content.Document||para.Class!==line.para.Paragraph||
    !Number.isInteger(run.Position)||run.Position<0)return null
  let offset=0
  for(let i=0;i<doc.Position;i++)offset+=item.lines[i].text.length+1
  if(para.Position===line.runs.length){
    // Ctrl+A includes the final paragraph mark. It has no visible text.
    if(run.Class!==para.Class.GetParaEndRun()||run.Position>1)return null
    return offset+line.text.length+run.Position
  }
  const part=line.runs[para.Position]
  if(!part||part.run.Run!==run.Class||run.Position>run.Class.Content.length)return null
  for(let i=0;i<para.Position;i++)offset+=line.runs[i].text.length
  return offset+Array.from(part.text).slice(0,run.Position).join('').length
}

function focus(editor,item,controller){
  const selected=controller.selection.textSelection
  if(!selected)return {key:null}
  if(item?.raw!==selected)return null
  let cell
  if(item.type==='table'){
    const table=item.d.Table,active=table.CurCell
    const row=active?.Row?.Index,column=active?.Index
    if(!item.rows[row]||item.rows[row][column]===undefined||controller.getTargetDocContent()!==active.Content||
      table.Selection.Use&&table.Selection.Type!==1)return null
    const source=item.d.GetRow(row).GetCell(column)
    if(source.Cell!==active)return null
    const body=readText(source.GetContent())
    if(!body||body.content.Document!==active.Content||body.text!==item.rows[row][column])return null
    cell={...body,row,column}
  }
  const source=cell||item
  if(!source.lines)return null
  const doc=source.content.Document,sel=doc.Selection
  if(sel.Start||sel.Flag)return null
  const a=doc.GetContentPosition(!!sel.Use,true),b=doc.GetContentPosition(!!sel.Use,false)
  const key=[cell?.row,cell?.column,sel.Use,a.map(p=>p.Position),b.map(p=>p.Position),source.text]
  if(!sel.Use)return {key,cell}
  const x=position(source,a),y=position(source,b)
  if(x===null||y===null)return null
  const start=Math.min(x,y),end=Math.min(source.text.length,Math.max(x,y))
  const text=source.text.slice(start,end)
  const actual=editor.asc_GetSelectedText()?.replaceAll('\r\n','\n')
  if(!text.trim()||actual!==text&&!(end===source.text.length&&actual===text+'\n'))return null
  return {key,cell,range:{start,end,text}}
}

export function displayText(item){
  if(item.rows)return item.rows.map((row,i)=>'R'+(i+1)+' '+row.map(compact).join(' | ')).join(' / ')
  return item.text.replaceAll('\n',' | ')
}
export function describe(index,item,limit){
  const coords=Object.values(item.bounds).map(v=>Math.round(v*10)/10).join(',')
  const text=compact(item.rows?displayText(item):item.text)
  return clip(ref(index,item.object)+' '+item.type+' ['+coords+'%]'+(text?' = '+text:''),limit)
}

// Only the small public state crosses the private port. Object references,
// native history, caret positions and raw content remain in this frame.
export function snapshot(editor,builder,editable=true){
  if(!editor?.isNormalMode())return null
  const presentation=builder.Slide.Api.GetPresentation()
  const index=presentation.GetCurSlideIndex(),count=presentation.GetSlidesCount()
  const model=presentation.Presentation,slide=presentation.GetCurrentSlide()
  if(model.Api!==editor||!Number.isSafeInteger(index)||!Number.isSafeInteger(count)||
    index<0||index>=count||count>9999999||!slide)return null
  const controller=slide.Slide.graphicObjects,selected=controller.selectedObjects,marked=model.GetSelectedSlides()
  const state={tools:1,index,count,ref:ref(index),values:[],partial:true,busy:false,canEdit:false}
  const context={presentation,model,slide,index,count,editor,builder}
  const key=[slide.Slide.Id,model.RecalcId]
  state.busy=!!(editor.isLongAction()||editor.getCurrentPage()!==index||editor.GetCurrentVisiblePage()!==index||
    model.CompositeInput||model.IsFocusOnNotes()||model.CollaborativeEditing.Get_GlobalLock()||
    marked.length!==1||marked[0]!==index||selected.length>1||controller.selection.groupSelection||
    controller.selection.chartSelection||controller.selection.cropSelection||controller.selection.geometrySelection||
    controller.arrTrackObjects?.length||controller.arrPreTrackObjects?.length)
  if(state.busy||!available(slide)||!unlocked(model)||model.viewMode||editor.isViewMode||editor.isFinal?.()||!editor.canEdit()||
    !model.CanEdit()||!editable)return {state,key}
  const tree=drawings(slide)
  if(tree.length>9999999)return {state,key}
  if(selected.length){
    const number=tree.indexOf(selected[0])+1
    context.target=objectAt(builder,slide,number)
    if(!context.target)return {state,key}
    state.ref=ref(index,number)
  }
  const selection=focus(editor,context.target,controller)
  if(!selection){state.busy=true;return {state,key}}
  key.push(context.target?.raw.Id,selection.key)
  context.cell=selection.cell
  context.range=selection.range
  state.canEdit=true
  state.partial=false
  if(context.range){
    const line=state.ref+' selection = '+context.range.text.replaceAll('\n',' | ')
    state.values.push(clip(line,180))
    if(line.length>180)state.partial=true
  }
  if(context.cell){
    const {row,column,text}=context.cell
    const line=state.ref+' R'+(row+1)+'C'+(column+1)+' = '+compact(text)
    state.values.push(clip(line,180))
    if(line.length>180)state.partial=true
  }
  function include(item){
    if(item){
      const value=describe(index,item,180)
      if(value.endsWith('…'))state.partial=true
      state.values.push(value)
      key.push(item.raw.Id)
    }else state.partial=true
  }
  if(context.target)include(context.target)
  for(let i=1;i<=tree.length;i++){
    if(i>80||state.values.length>=18){state.partial=true;break}
    if(i!==context.target?.object)include(objectAt(builder,slide,i))
  }
  return {state,key,context}
}
