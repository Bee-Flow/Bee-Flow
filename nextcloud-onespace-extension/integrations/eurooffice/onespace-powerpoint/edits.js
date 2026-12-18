// SPDX-License-Identifier: AGPL-3.0-or-later
import {available,drawings,objectAt,ref} from './presentation.js'
import {background} from './inspect.js'
import {arrange,moveObjects,matchesLayout,planCells,updateCells} from './layout.js'
import {fill,formatShape,matchesStyle,planText,writeText} from './text.js'
import {createSlide,createVisual,matchesSlide,matchesVisual,position,positioned} from './visuals.js'

function prepare(view,edit){
  const {builder,slide,index,target,range,presentation}=view
  const {kind}=edit
  const plan={edit,index,id:slide.Slide.Id,number:drawings(slide).length}
  if(kind==='select'){
    const next=presentation.GetSlideByIndex(edit.slide-1)
    if(!available(next))return null
    if(edit.object&&!objectAt(builder,next,edit.object))return null
    return {...plan,id:next.Slide.Id,index:edit.slide-1,object:edit.object}
  }
  if(kind==='add')return view.count<9999999?{...plan,index:index+1}:null
  if(kind==='background')return slide.Slide.backgroundLock.Lock.Is_Locked()?null:plan
  if(['shape','chart','table'].includes(kind))return plan.number<9999999?{...plan,object:plan.number+1}:null
  if(kind==='arrange'){
    const moves=arrange(edit.objects.map(n=>objectAt(builder,slide,n)),edit.align)
    return moves?{...plan,moves}:null
  }
  const item=kind==='selection'?target:objectAt(builder,slide,edit.object)
  if(!item)return null
  const {raw,bounds}=item
  if(kind==='position'){
    if(raw.getNoMove()||raw.getNoResize()||raw.getNoChangeAspect()&&
      Math.abs(edit.w/edit.h-bounds.w/bounds.h)>.001)return null
  }else if(kind==='cells'){
    plan.cells=planCells(item,edit)
    if(!plan.cells)return null
  }else if(kind==='selection'&&view.cell){
    const {row,column}=view.cell
    const replacement=planText(view.cell,edit,range)
    if(!replacement)return null
    plan.cells={expected:item.rows.map(values=>[...values])}
    plan.cells.expected[row][column]=replacement.text
  }else if(item.type!=='shape')return null
  else if(kind==='style'){
    if(!item.text&&(!edit.fill||Object.keys(edit).length!==3))return null
  }else if(['selection','replace','text'].includes(kind)){
    plan.text=planText(item,edit,range)
    if(!plan.text)return null
  }else return null
  return {...plan,item,object:item.object,objectId:raw.Id}
}

// ApiTable.Select enters cell editing. Selecting the frame through the
// native drawing controller keeps selection and subsequent edits unambiguous.
function selectObject(slide,item,index){
  if(!item)return false
  if(item.type!=='table')return item.d.Select(true)
  const controller=slide.Slide.graphicObjects
  controller.resetSelection()
  controller.selectObject(item.raw,index)
  controller.updateSelectionState()
  controller.updateOverlay()
  return controller.selectedObjects.length===1&&controller.selectedObjects[0]===item.raw
}

function navigate(view,plan){
  const {editor,model,presentation,builder}=view
  model.RemoveSelection()
  editor.goToPage(plan.index)
  const slide=presentation.GetCurrentSlide()
  if(presentation.GetCurSlideIndex()!==plan.index||!available(slide)||slide.Slide.Id!==plan.id)return false
  if(plan.object&&!selectObject(slide,objectAt(builder,slide,plan.object),plan.index))return false
  const selected=slide.Slide.graphicObjects.selectedObjects
  return editor.GetCurrentVisiblePage()===plan.index&&selected.length===(plan.object?1:0)&&
    (!plan.object||selected[0]===drawings(slide)[plan.object-1])
}

function locked(view,plan,common){
  const {slide,model}=view
  if(plan.item||plan.moves){
    const objects=plan.moves?plan.moves.map(m=>m.item.raw):[plan.item.raw]
    return model.Document_Is_SelectionLocked(common.changestype_Drawing_Props,null,false,objects,true)
  }
  if(plan.edit.kind==='background')return model.Document_Is_SelectionLocked(common.changestype_SlideBg,[slide.Slide],false,null,true)
  return false
}

function apply(view,plan,common){
  const {builder,slide,presentation,index,model}=view
  const api=builder.Slide.Api,{edit,item}=plan
  // The text body's native input routine replaces a live range, including
  // a selection spanning paragraphs, within the already open undo point.
  if(edit.kind==='selection')return (view.cell||item).content.Document.EnterText(edit.text)
  if(view.target)model.RemoveSelection()
  if(edit.kind==='add'){
    plan.created=createSlide(api,presentation,index,edit)
    return !!plan.created
  }
  if(edit.kind==='background')return slide.SetBackground(fill(api,edit.color))
  if(plan.moves){moveObjects(slide,plan.moves);return true}
  if(item){
    if(plan.cells)updateCells(api,plan.cells)
    else if(edit.kind==='style')formatShape(api,item.d,edit)
    else if(edit.kind==='position')position(slide,item.d,edit)
    else writeText(api,item.d,plan.text)
    return true
  }
  const d=createVisual(api,slide,edit)
  if(!d||model.Document_Is_SelectionLocked(common.changestype_AddShape,d.Drawing,false,null,true))return false
  plan.objectId=d.Drawing.Id
  return slide.AddObject(d)
}

// Verify the concrete state of this same deck, never an editor success flag.
export function verify(view,plan){
  const {presentation,builder,count}=view
  const {edit,index}=plan
  const slide=presentation.GetCurrentSlide()
  if(!available(slide)||presentation.GetCurSlideIndex()!==index)return false
  if(edit.kind==='add')return presentation.GetSlidesCount()===count+1&&
    presentation.GetSlideByIndex(index-1).Slide.Id===plan.id&&matchesSlide(builder,slide,plan.created,edit)
  if(slide.Slide.Id!==plan.id||presentation.GetSlidesCount()!==count)return false
  if(edit.kind==='background')return background(slide)===edit.color.toUpperCase()
  if(plan.moves)return matchesLayout(builder,slide,plan.moves)
  const item=objectAt(builder,slide,plan.object)
  if(!item||item.raw.Id!==plan.objectId)return false
  if(plan.cells)return JSON.stringify(item.rows)===JSON.stringify(plan.cells.expected)
  if(edit.kind==='style')return item.text===plan.item.text&&matchesStyle(item,edit)
  if(edit.kind==='position')return item.text===plan.item.text&&positioned(item,edit)
  if(plan.text)return item.text===plan.text.text
  return drawings(slide).length===plan.number+1&&matchesVisual(item,edit)
}

// Use the editor's native, synchronous builder action. No script is built
// from file or chat data. The local checkpoint belongs only to the new,
// empty undo point. Never run a general Undo against somebody else's work.
export function execute(view,edit,common,current){
  const {editor,model}=view,history=model.History
  if(!current()||editor.evalCommand||editor.isGroupActions()||history.TurnOffHistory||
    history.UndoRedoInProgress||history.PosInCurPoint!=null||editor.pluginsManager?.queueCommands?.length)return null
  const plan=prepare(view,edit)
  if(!plan||locked(view,plan,common)||!current())return null
  const last=ref(plan.index,plan.object)
  if(edit.kind==='select')return navigate(view,plan)?last:null
  const previous=history.Points[history.Index]
  if(typeof editor._onEndBuilderScript!=='function'||!editor.canRunBuilderScript())return null
  const point=history.Points[history.Index]
  let saved=false,ok=false,committed=false
  try{
    if(!point||point===previous||point.Items.length||!history.CanAddChanges()||!current())return null
    history.SavePointIndex()
    saved=true
    if(!apply(view,plan,common))return null
    model.Recalculate()
    ok=editor.canEdit()&&history.Points[history.Index]===point&&verify(view,plan)
  }finally{
    try{
      if(saved&&history.Points[history.Index]===point){
        if(ok)history.ClearPointIndex()
        else{
          history.UndoToPointIndex()
          model.SetSelectionState(point.State)
        }
      }
    }finally{committed=editor._onEndBuilderScript()}
  }
  if(!ok)return null
  if(!committed||editor.getLogicDocument()!==model||!verify(view,plan))throw Error('Presentation verification failed')
  if(plan.object)selectObject(view.slide,objectAt(view.builder,view.slide,plan.object),view.index)
  return last
}
