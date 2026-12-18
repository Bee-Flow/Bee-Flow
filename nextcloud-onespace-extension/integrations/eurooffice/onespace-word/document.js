// SPDX-License-Identifier: AGPL-3.0-or-later
import {knownStyle,safeText} from './operations.js'

// Use the main document's *physical* block order. Fields and unsupported
// objects keep their position, so skipping one can never renumber a target.
export function refAt(doc,index){
  if(!Number.isInteger(index)||index<0||index>=doc.GetElementsCount())return ''
  const type=doc.GetElement(index)?.GetClassType()
  return type==='paragraph'?'P'+(index+1):type==='table'?'T'+(index+1):''
}
export const indexOf=ref=>Number(ref.slice(1))-1
export function blockAt(doc,ref){
  const index=indexOf(ref)
  return ref&&refAt(doc,index)===ref?doc.GetElement(index):null
}

function visible(item){
  return !!item&&!item.IsHidden?.()&&!item.Pr?.Hidden&&!item.Pr?.Vanish&&!item.Pr?.PrChange&&
    !item.Lock?.Is_Locked()&&item.GetReviewType()===0
}
function hidden(run){
  return !visible(run)||run.IsMathRun()||run.Get_CompiledPr(false).Vanish
}
export function styleName(para){
  const name=para.GetStyle()?.GetName()
  return !name?'Normal':knownStyle(name)?name:''
}

// GetText() can include hidden runs, fields or paragraph marks. Accept only
// ordinary text and spaces, and check the assembled string before slicing.
// Keep native Unicode scalar offsets separate from JavaScript string offsets.
export function paragraph(para,scan){
  const model=para?.Paragraph
  if(!visible(model)||hidden(model.GetParaEndRun()))return null
  const length=para.GetElementsCount()
  if(!Number.isInteger(length)||length<0||length>2048)return null
  let text='',points=0
  const runs=[]
  for(let i=0;i<length;i++){
    const part=para.GetElement(i)
    const run=part?.Run
    if(part?.GetClassType()!=='run'||hidden(run)||points+run.Content.length>32768)return null
    // Count work even when later runs make this paragraph ineligible.
    if(scan&&(scan.remaining-=run.Content.length)<0)return null
    const start=text.length
    for(const item of run.Content){
      if(!item.IsText?.()&&!item.IsSpace?.())return null
      text+=String.fromCodePoint(item.GetCodePoint())
    }
    runs.push({run,start,end:text.length,offset:points+i})
    points+=run.Content.length
  }
  return safeText(text,65536)?{para,text,runs}:null
}

export function visibleTable(table){
  return visible(table?.Table)&&table.GetRowsCount()>0
}
export function cellAt(table,row,column,scan){
  if(!visibleTable(table)||row<0||column<0||row>=table.GetRowsCount())return null
  const line=table.GetRow(row)
  if(!visible(line?.Row)||column>=line.GetCellsCount())return null
  const item=line.GetCell(column)
  const cell=item?.Cell
  if(!cell||cell.Get_GridSpan()!==1||cell.GetVMerge()!==1||
    table.Table.GetVMergeCount(column,row)!==1)return null
  const content=item.GetContent()
  return content.GetElementsCount()===1?paragraph(content.GetElement(0),scan):null
}

// Ranges add one position at every formatting boundary, even for empty
// runs. Pick the first and last actual character to avoid styling a neighbor.
export function offsets(p,start,end){
  if(start<0||end<=start||end>p.text.length)return null
  const first=p.runs.find(r=>r.end>start)
  const last=p.runs.find(r=>r.start<end&&r.end>=end)
  if(!first||!last)return null
  const chars=(r,n)=>Array.from(p.text.slice(r.start,n)).length
  return [first.offset+chars(first,start),last.offset+chars(last,end)]
}

function position(p,path){
  if(path.length!==3||path[1].Class!==p.para.Paragraph)return null
  const i=path[1].Position
  if(i===p.runs.length)return p.text.length
  const r=p.runs[i], n=path[2].Position
  if(!r||path[2].Class!==r.run||!Number.isInteger(n)||n<0||n>r.run.Content.length)return null
  let offset=r.start
  for(let j=0;j<n;j++)offset+=r.run.Content[j].GetCodePoint()>65535?2:1
  return offset
}
export function selected(model,p){
  if(!model.Selection.Use||!p)return null
  const a=position(p,model.GetContentPosition(true,true)),b=position(p,model.GetContentPosition(true,false))
  if(a===null||b===null||a===b)return null
  const start=Math.min(a,b),end=Math.max(a,b)
  const text=p.text.slice(start,end)
  const actual=model.GetSelectedText(false,{Numbering:false})
  if(!text.trim()||actual!==text&&actual!==text+'\r\n')return null
  return {start,end,text}
}

export function accessible(model){
  const settings=model.GetDocumentSettings()
  const protection=settings?.DocumentProtection
  return !!settings&&!protection?.enforcement&&!protection?.getEnforcement?.()&&!protection?.formatting&&
    !protection?.getRestrictionType?.()&&!settings.WriteProtection&&!model.IsTrackRevisions()
}
export function editable(editor,model){
  return model.Api===editor&&editor.getLogicDocument()===model&&editor.canEdit()&&!editor.isViewMode&&
    typeof editor.canRunBuilderScript==='function'&&typeof editor._onEndBuilderScript==='function'&&
    typeof model.CancelAction==='function'&&typeof model.IsPostActionLockCheck==='function'&&
    typeof model.History.CanAddChanges==='function'&&
    !editor.isFinal()&&!editor.isLongAction()&&!model.IsActionStarted()&&!model.CollaborativeEditing.Get_GlobalLock()&&
    !model.History.TurnOffHistory&&accessible(model)&&model.GetDocPosType()===0&&
    !model.Selection.Start&&!model.Selection.Flag&&(!model.Selection.Use||model.Selection.StartPos===model.Selection.EndPos)
}

// Identity stays in this iframe. The two paths distinguish equal text at
// two different places, even within a single run.
const identities=new WeakMap()
let serial=0
function id(item){
  if(!item||typeof item!=='object')return 0
  if(!identities.has(item))identities.set(item,++serial)
  return identities.get(item)
}
export function selectionKey(model){
  const selection=model.Selection
  const path=start=>model.GetContentPosition(!!selection.Use,start).map(x=>[id(x.Class),x.Position,x.Type,x.Type2])
  return JSON.stringify([id(model),model.GetDocPosType(),selection.Use,selection.Flag,path(true),path(false)])
}
function binding(model,p){
  const history=model.History
  const point=history.Points[history.Index]
  // Autosave prepends bookkeeping to the current undo point. Its length
  // changes even when the most recent actual edit and selection do not.
  return [history.Index,id(point),id(point?.Items.at(-1)),selectionKey(model),p?.text]
}

export function snapshot(editor,api){
  const doc=api.GetDocument(), model=doc.Document
  if(model.Api!==editor||model.GetDocPosType()!==0)return null
  const count=doc.GetElementsCount(),sel=model.Selection
  const index=sel.Use?sel.EndPos:model.CurPos.ContentPos
  const ref=refAt(doc,index)
  if(!ref||count>9999999)return null
  const busy=!!(editor.isLongAction()||model.IsActionStarted()||sel.Start||model.CollaborativeEditing.Get_GlobalLock())
  const state={tools:1,ref,count,busy,canEdit:false,partial:true,values:[]}
  if(busy||!accessible(model)||sel.Flag||sel.Use&&sel.StartPos!==sel.EndPos)return {state}
  const element=doc.GetElement(index)
  const p=ref[0]==='P'?paragraph(element):null
  if(!p&&!visibleTable(element))return {state}
  state.canEdit=!!editable(editor,model)
  state.partial=false
  if(p){
    const style=styleName(element)
    if(style)state.values.push(ref+' ['+style+']')
    if(sel.Use){
      const range=selected(model,p)
      if(!range)state.partial=true
      else{
        let text=range.text
        while(text&&state.values.length<18){
          const prefix=ref+' = '
          let end=Math.min(text.length,180-prefix.length)
          if(/[\uD800-\uDBFF]/.test(text[end-1]))end--
          state.values.push(prefix+text.slice(0,end))
          text=text.slice(end)
        }
        state.partial=!!text
      }
    }
  }else if(sel.Use)state.partial=true
  return {state,anchor:binding(model,p)}
}
