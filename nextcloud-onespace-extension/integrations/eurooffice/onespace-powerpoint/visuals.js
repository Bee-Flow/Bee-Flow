// SPDX-License-Identifier: AGPL-3.0-or-later
import {background} from './inspect.js'
import {drawings,objectAt} from './presentation.js'
import {fill,formatParagraph,formatShape,ink,matchesStyle,writeText} from './text.js'

// User coordinates are percentages of this particular slide. Only the
// native builder receives English Metric Units.
function geometry(slide,b){
  const x=slide.GetWidth()/100,y=slide.GetHeight()/100
  return {x:Math.round(b.x*x),y:Math.round(b.y*y),w:Math.round(b.w*x),h:Math.round(b.h*y)}
}
export function position(slide,d,edit){
  const {x,y,w,h}=geometry(slide,edit)
  d.SetSize(w,h)
  if(d.GetClassType()==='table'){
    // SetSize updates the row/column grid, but leaves the old graphic frame
    // extent in the saved PPTX on this engine.
    d.Drawing.spPr.xfrm.setExtX(w/36000)
    d.Drawing.spPr.xfrm.setExtY(h/36000)
  }
  d.SetPosition(x,y)
}
export const positioned=(item,b)=>['x','y','w','h'].every(k=>Math.abs(item.bounds[k]-b[k])<.01)

function shape(api,slide,edit){
  const textBox=edit.type==='text',box=geometry(slide,edit)
  const paint=edit.fill||(textBox?'':'#19578C')
  const d=api.CreateShape(textBox?'rect':edit.type,box.w,box.h,
    paint?fill(api,paint):api.CreateNoFill(),api.CreateStroke(0,api.CreateNoFill()))
  d.SetPosition(box.x,box.y)
  if(edit.text){
    const padding=textBox?0:Math.min(90000,box.h/10,box.w/10)
    d.SetPaddings(padding,padding,padding,padding)
    d.SetVerticalTextAlign(edit.vertical||'center')
    writeText(api,d,edit)
    formatShape(api,d,{size:20,align:textBox?'left':'center',color:ink(paint||background(slide)||'#FFFFFF'),...edit})
  }
  return d
}

const types={bar:'horizontalBar',column:'bar',line:'lineNormal',pie:'pie'}
function chart(api,slide,edit){
  const b=geometry(slide,edit)
  const d=api.CreateChart(types[edit.type],[edit.values],[edit.title||'Series 1'],edit.labels,b.w,b.h,2)
  d.SetPosition(b.x,b.y)
  if(edit.title)d.SetTitle(edit.title,16,true)
  d.SetLegendPos(edit.type==='pie'?'right':'none')
  return d
}
function table(api,slide,edit){
  const rows=edit.rows,cols=rows[0].length
  const d=api.CreateTable(cols,rows.length)
  const b=geometry(slide,edit)
  const size=Math.max(8,Math.min(18,Math.floor(b.h/(rows.length*22000)),Math.floor(b.w/(cols*64000))))
  for(const [i,row] of rows.entries()){
    for(const [j,value] of row.entries()){
      const cell=d.GetRow(i).GetCell(j)
      const p=cell.GetContent().GetElement(0)
      if(value)p.AddText(value)
      cell.SetVerticalAlign('center')
      cell.SetShd('clear',...(i===0?[24,65,101]:i%2?[238,244,249]:[255,255,255]))
      formatParagraph(p,{bold:i===0,size,color:i===0?'#FFFFFF':'#13283F',
        align:i&&/^-?\d+(?:[.,]\d+)?%?$/.test(value)?'right':'left'})
    }
  }
  position(slide,d,edit)
  return d
}

export function createVisual(api,slide,edit){
  if(edit.kind==='shape')return shape(api,slide,edit)
  if(edit.kind==='chart')return chart(api,slide,edit)
  if(edit.kind==='table')return table(api,slide,edit)
  return null
}

function matchesChart(d,edit){
  if(d.GetChartType()!==types[edit.type]||edit.title&&d.GetTitle().trimEnd()!==edit.title.trimEnd())return false
  const series=d.Chart.getAllSeries()
  if(series.length!==1)return false
  const labels=series[0].cat.strRef?.strCache?.pts,values=series[0].val.numRef?.numCache?.pts
  return labels?.length===edit.labels.length&&values?.length===edit.values.length&&
    edit.labels.every((label,i)=>labels[i].val===label&&Number(values[i].val)===edit.values[i])
}

export function matchesVisual(item,edit){
  if(!positioned(item,edit))return false
  if(edit.kind==='chart')return item.type==='chart'&&matchesChart(item.d,edit)
  if(edit.kind==='table')return item.type==='table'&&JSON.stringify(item.rows)===JSON.stringify(edit.rows)
  return item.type==='shape'&&item.raw.getPresetGeom()===(edit.type==='text'?'rect':edit.type)&&
    item.text===(edit.text||'')&&matchesStyle(item,edit)
}

export function createSlide(api,presentation,index,edit){
  const slide=api.CreateSlide()
  const color=ink(edit.background||'#FFFFFF')
  if(edit.background&&!slide.SetBackground(fill(api,edit.background)))return null
  const parts=[]
  if(edit.title)parts.push({type:'text',x:7,y:6,w:86,h:20,text:edit.title,bold:true,
    color,size:edit.title.length>75?26:edit.title.length>42?32:38})
  if(edit.body)parts.push({type:'text',x:7,y:edit.title?30:10,w:86,h:edit.title?62:80,
    text:edit.body,color,size:edit.body.length>280||edit.body.split('\n').length>8?16:22,vertical:'top'})
  for(const part of parts)if(!slide.AddObject(shape(api,slide,part)))return null
  presentation.AddSlide(slide,index+1)
  return {id:slide.Slide.Id,parts}
}
export function matchesSlide(builder,slide,expected,edit){
  return slide.Slide.Id===expected.id&&(!edit.background||background(slide)===edit.background.toUpperCase())&&
    drawings(slide).length===expected.parts.length&&expected.parts.every((part,i)=>{
      const item=objectAt(builder,slide,i+1)
      return !!item&&matchesVisual(item,part)
    })
}
