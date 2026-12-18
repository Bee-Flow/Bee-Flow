// SPDX-License-Identifier: AGPL-3.0-or-later
import {objectAt} from './presentation.js'
import {positioned} from './visuals.js'
import {writeText} from './text.js'

// Compute and check the whole arrangement before moving a single object.
// Equal gaps use the actual widths or heights, not equal center distances.
export function arrange(items,align){
  if(items.some(item=>!item||item.raw.getNoMove()||item.d.GetRotation()!==0))return null
  const horizontal=['left','center','right','distributeX'].includes(align)
  const axis=horizontal?'x':'y',size=horizontal?'w':'h'
  const first=Math.min(...items.map(item=>item.bounds[axis]))
  const last=Math.max(...items.map(item=>item.bounds[axis]+item.bounds[size]))
  const distribute=align.startsWith('distribute')
  const gap=(last-first-items.reduce((sum,item)=>sum+item.bounds[size],0))/(items.length-1)
  if(distribute&&gap<-.001)return null
  const order=[...items].sort((a,b)=>a.bounds[axis]-b.bounds[axis]||a.object-b.object)
  let next=first
  return order.map(item=>{
    const goal={...item.bounds}
    if(distribute){
      goal[axis]=next
      next+=goal[size]+gap
    }else if(align==='left'||align==='top')goal[axis]=first
    else if(align==='right'||align==='bottom')goal[axis]=last-goal[size]
    else goal[axis]=(first+last-goal[size])/2
    return {item,goal}
  })
}
export function moveObjects(slide,moves){
  for(const {item,goal} of moves){
    item.d.SetPosition(Math.round(slide.GetWidth()*goal.x/100),Math.round(slide.GetHeight()*goal.y/100))
  }
}
export function matchesLayout(builder,slide,moves){
  return moves.every(({item,goal})=>{
    const fresh=objectAt(builder,slide,item.object)
    return fresh?.raw.Id===item.raw.Id&&fresh.text===item.text&&positioned(fresh,goal)
  })
}

export function planCells(item,edit){
  if(item.type!=='table'||edit.row-1+edit.rows.length>item.rows.length)return null
  const expected=item.rows.map(row=>[...row]),changes=[]
  for(const [i,row] of edit.rows.entries()){
    const r=edit.row-1+i
    if(edit.column-1+row.length>expected[r].length)return null
    for(const [j,value] of row.entries()){
      const c=edit.column-1+j
      const cell=item.d.GetRow(r).GetCell(c)
      if(!cell||cell.GetContent().GetElementsCount()!==1)return null
      if(value===expected[r][c])continue
      changes.push({cell,value})
      expected[r][c]=value
    }
  }
  return changes.length?{changes,expected}:null
}
export function updateCells(api,plan){
  for(const {cell,value} of plan.changes)writeText(api,cell,{text:value})
}
