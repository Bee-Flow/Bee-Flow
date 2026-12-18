// SPDX-License-Identifier: AGPL-3.0-or-later
import {safeText} from './operations.js'
import {accessible,blockAt,cellAt,editable,indexOf,offsets,paragraph,refAt,selected,selectionKey,styleName,visibleTable} from './document.js'

function unique(p,find){
  if(find===undefined)return {start:0,end:p.text.length}
  const start=p.text.indexOf(find)
  return start<0||start!==p.text.lastIndexOf(find)?null:{start,end:start+find.length}
}
function clearTargetSelection(doc,ref){
  const selection=doc.Document.Selection
  if(selection.Use&&selection.StartPos===indexOf(ref))doc.RemoveSelection()
}
function select(doc,ref,find){
  const element=blockAt(doc,ref)
  if(ref[0]==='T'){
    if(!visibleTable(element))return null
    return {
      ref,apply:()=>element.Select(),
      verify:()=>doc.Document.Selection.Use&&doc.Document.Selection.StartPos===indexOf(ref)&&
        doc.Document.Selection.EndPos===indexOf(ref)&&element.Table.IsCellSelection(),
    }
  }
  const p=paragraph(element)
  const span=p&&unique(p,find)
  if(!span||!p.text.trim())return null
  return {
    ref,apply:()=>element.GetRange(...offsets(p,span.start,span.end))?.Select(),
    verify:()=>{
      const next=selected(doc.Document,paragraph(blockAt(doc,ref)))
      return next?.start===span.start&&next.end===span.end&&next.text===p.text.slice(span.start,span.end)
    },
  }
}

// Word keeps formatting on runs. Remove characters from the affected spans
// right-to-left and insert in the first run, never rebuild the paragraph.
function substitute(p,start,end,value){
  // The mandatory paragraph added after a new table initially consists
  // only of its paragraph mark. Create its first ordinary text run.
  if(!p.runs.length)return start===0&&end===0&&!!p.para.AddText(value)
  let anchor
  for(let i=p.runs.length-1;i>=0;i--){
    const r=p.runs[i]
    if(r.end<=start||r.start>=end)continue
    const a=Array.from(p.text.slice(r.start,Math.max(start,r.start))).length
    const b=Array.from(p.text.slice(r.start,Math.min(end,r.end))).length
    if(a===b)continue
    r.run.Remove_FromContent(a,b-a,true)
    anchor={run:r.run,at:a}
  }
  if(!anchor&&start===end&&!p.text)anchor={run:p.runs[0].run,at:0}
  if(!anchor)return false
  if(value)anchor.run.AddText(value,anchor.at)
  return true
}
function replace(doc,p,edit,ref){
  const {kind,find,text}=edit
  const ranges=[]
  if(kind==='replace'&&edit.all){
    for(let i=p.text.indexOf(find);i!==-1;i=p.text.indexOf(find,i+find.length)){
      if(ranges.length>=100)return null
      ranges.push({start:i,end:i+find.length})
    }
  }else{
    const span=kind==='selection'?selected(doc.Document,p):unique(p,find)
    if(!span)return null
    ranges.push(span)
  }
  if(!ranges.length)return null
  let expected=p.text
  for(const {start,end} of ranges.reverse())expected=expected.slice(0,start)+text+expected.slice(end)
  if(p.text===expected||!safeText(expected,32768))return null
  return {
    ref,
    apply(){
      clearTargetSelection(doc,ref)
      return ranges.every(({start,end})=>substitute(p,start,end,text))
    },
    verify:()=>paragraph(blockAt(doc,ref))?.text===expected,
  }
}

function formatMatches(p,edit,span){
  if(edit.align&&p.para.GetJc()!==(edit.align==='justify'?'both':edit.align))return false
  const runs=p.text.length?p.runs.filter(r=>r.end>span.start&&r.start<span.end&&r.start<r.end).map(r=>r.run):
    [p.para.Paragraph.GetParaEndRun()]
  return runs.length>0&&runs.every(run=>{
    const pr=run.Get_CompiledPr(false), c=pr.Color
    return (edit.bold===undefined||edit.bold===!!pr.Bold)&&
      (edit.italic===undefined||edit.italic===!!pr.Italic)&&
      (edit.underline===undefined||edit.underline===!!pr.Underline)&&
      (edit.fontSize===undefined||edit.fontSize===pr.FontSize)&&
      (!edit.color||c&&!c.Auto&&(c.r<<16|c.g<<8|c.b)===parseInt(edit.color.slice(1),16))
  })
}
function format(doc,p,edit){
  const {ref,find,bold,italic,underline,fontSize,color,align}=edit
  const span=unique(p,find)
  if(!span)return null
  // Range formatting can split a run. Recompute the native offsets before
  // the next property. Paragraph sizes are half points, range sizes points.
  function target(){
    if(!find)return p.para
    const current=paragraph(p.para)
    return current.para.GetRange(...offsets(current,span.start,span.end))
  }
  return {
    ref,
    apply(){
      if(align)p.para.SetJc(align==='justify'?'both':align)
      if(bold!==undefined)target().SetBold(bold)
      if(italic!==undefined)target().SetItalic(italic)
      if(underline!==undefined)target().SetUnderline(underline)
      if(fontSize)target().SetFontSize(find?fontSize:fontSize*2)
      if(color){
        const rgb=parseInt(color.slice(1),16)
        target().SetColor(rgb>>16,rgb>>8&255,rgb&255)
      }
      return true
    },
    verify(){
      const next=paragraph(blockAt(doc,ref))
      return next?.text===p.text&&formatMatches(next,edit,span)
    },
  }
}

// A through-range is contiguous in the document, not a filter. Reject the
// entire request before opening history if *any* member is ineligible.
function series(doc,edit,style){
  const start=indexOf(edit.ref), end=indexOf(edit.through||edit.ref)
  const plans=[]
  let length=0,runs=0
  for(let i=start;i<=end;i++){
    const ref='P'+(i+1),p=paragraph(blockAt(doc,ref))
    if(!p||(length+=p.text.length)>200000||(runs+=p.runs.length)>4096)return null
    const plan=edit.kind==='style'?{
      apply(){p.para.SetStyle(style);return true},
      verify(){
        const next=paragraph(blockAt(doc,ref))
        return next?.text===p.text&&styleName(next.para)===edit.style
      },
    }:format(doc,p,{...edit,ref})
    if(!plan)return null
    plans.push(plan)
  }
  return {ref:edit.ref,apply:()=>plans.every(p=>p.apply()),verify:()=>plans.every(p=>p.verify())}
}

function cells(doc,edit){
  const {ref,row,column,rows}=edit
  const table=blockAt(doc,ref)
  if(!visibleTable(table))return null
  const targets=[]
  const scan={remaining:200000}
  for(let i=0;i<rows.length;i++){
    for(let j=0;j<rows[i].length;j++){
      const r=row-1+i,c=column-1+j,p=cellAt(table,r,c,scan)
      if(!p)return null
      targets.push({r,c,p,value:rows[i][j]})
    }
  }
  return {
    ref,
    apply(){
      clearTargetSelection(doc,ref)
      return targets.every(({p,value})=>p.text===value||substitute(p,0,p.text.length,value))
    },
    verify(){
      const next=blockAt(doc,ref)
      return targets.every(({r,c,value})=>cellAt(next,r,c)?.text===value)
    },
  }
}

function insert(api,doc,edit,style){
  const {kind,after,rows,type}=edit
  const count=doc.GetElementsCount(), index=after?indexOf(after)+1:count
  if(after){
    const anchor=blockAt(doc,after)
    if(!(after[0]==='P'?paragraph(anchor):visibleTable(anchor)))return null
  }
  if(kind==='table'){
    const ref='T'+(index+1)
    const grid=doc.GetStyle('Table Grid')
    return {
      ref,
      apply(){
        const table=api.CreateTable(rows[0].length,rows.length)
        if(grid?.GetName()==='Table Grid')table.SetStyle(grid)
        for(let r=0;r<rows.length;r++){
          for(let c=0;c<rows[r].length;c++){
            if(rows[r][c])table.GetCell(r,c).GetContent().GetElement(0).AddText(rows[r][c])
          }
        }
        return doc.AddElement(index,table)
      },
      verify(){
        const table=blockAt(doc,ref)
        // Word always requires a trailing paragraph at the end of a table.
        return doc.GetElementsCount()===count+(index===count?2:1)&&visibleTable(table)&&
          table.GetRowsCount()===rows.length&&rows.every((row,r)=>table.GetRow(r).GetCellsCount()===row.length&&
            row.every((value,c)=>cellAt(table,r,c)?.text===value))
      },
    }
  }
  const lines=edit.items||[edit.text]
  let list
  return {
    ref:'P'+(index+1),
    apply(){
      if(kind==='list')list=doc.CreateNumbering(type==='number'?'numbered':'bullet')
      return lines.every((value,i)=>{
        const para=api.CreateParagraph()
        para.AddText(value)
        if(!doc.AddElement(index+i,para))return false
        if(style)para.SetStyle(style)
        if(list&&!para.SetNumbering(list.GetLevel(0)))return false
        return true
      })
    },
    verify(){
      return doc.GetElementsCount()===count+lines.length&&lines.every((value,i)=>{
        const p=paragraph(doc.GetElement(index+i))
        if(p?.text!==value||style&&styleName(p.para)!==edit.style)return false
        if(kind!=='list')return true
        const n=p.para.GetNumbering()
        // EuroOffice's built-in Decimal and Bullet numbering formats.
        return n?.GetLevelIndex()===0&&n.GetNumbering().Num===list.Num&&
          list.Num.GetLvl(0).GetFormat()===(type==='number'?13:5)
      })
    },
  }
}

function prepare(api,doc,edit,active){
  const {kind,find}=edit
  const ref=kind==='selection'?active:edit.ref
  const style=edit.style&&doc.GetStyle(edit.style)
  if(edit.style&&style?.GetName()!==edit.style)return null
  if(['insert','append','list','table'].includes(kind))return insert(api,doc,edit,style)
  if(kind==='cells')return cells(doc,edit)
  if(kind==='select')return select(doc,ref,find)
  if(kind==='style'||kind==='format')return series(doc,edit,style)
  if(!ref||ref[0]!=='P')return null
  const p=paragraph(blockAt(doc,ref))
  if(!p)return null
  if(['selection','replace','write'].includes(kind))return replace(doc,p,edit,ref)
  return null
}

// The same native builder transaction as a Word plug-in command, without
// passing any string to an evaluator. The editor checks coauthor locks at
// commit. A failed in-transaction readback cancels the entire undo point.
export function applyInEditor(editor,api,edit,active,current){
  const doc=api.GetDocument(), model=doc.Document
  if(!editable(editor,model)||!current()||editor.pluginsManager?.queueCommands?.length)return null
  const selection=selectionKey(model)
  const plan=prepare(api,doc,edit,active)
  if(!plan||!current()||!editable(editor,model)||!editor.canRunBuilderScript())return null
  let ok=false,committed
  try{
    ok=!!(model.IsActionStarted()&&model.History.CanAddChanges()&&model.IsPostActionLockCheck()&&
      editor.getLogicDocument()===model&&editor.canEdit()&&!editor.isViewMode&&!editor.isFinal()&&
      !model.CollaborativeEditing.Get_GlobalLock()&&accessible(model)&&current()&&selectionKey(model)===selection&&
      refAt(doc,model.CurPos.ContentPos)===active&&plan.apply()&&plan.verify())
  }finally{
    if(!ok)model.CancelAction()
    committed=editor._onEndBuilderScript()
  }
  if(!ok||!committed)return null
  if(!current()||editor.getLogicDocument()!==model||!plan.verify())throw Error('Word verification failed')
  return plan.ref
}
