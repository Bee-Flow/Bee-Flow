// SPDX-License-Identifier: AGPL-3.0-or-later
// node --test tests/bee-powerpoint*.mjs
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseEdit,safeText} from '../integrations/eurooffice/onespace-powerpoint/operations.js'
import {planText,ink,matchesStyle} from '../integrations/eurooffice/onespace-powerpoint/text.js'
import {arrange,planCells} from '../integrations/eurooffice/onespace-powerpoint/layout.js'
import {matchesVisual} from '../integrations/eurooffice/onespace-powerpoint/visuals.js'

const parse=(kind,input)=>parseEdit(kind,JSON.stringify(input))
const box={x:10,y:15,w:80,h:20}
const matrix=[['Land','Aantal'],['België',28]]

test('PowerPoint accepts only typed, bounded actions with native coordinates',()=>{
  for(const [kind,input] of [
    ['inspect',{mode:'slides',start:42}],['inspect',{mode:'text',slide:2,object:4,offset:300}],
    ['inspect',{mode:'find',query:'omzet'}],['select',{slide:2,object:1}],['selection',{text:'één'}],
    ['text',{object:2,text:'Dia 2\nVervolg'}],['replace',{object:2,find:'vijf',replace:'zes'}],
    ['style',{object:1,bold:false,italic:true,size:26,align:'right',fill:'#123456',color:'#abcdef'}],
    ['position',{object:2,...box}],['arrange',{objects:[1,3,7],align:'distributeX'}],
    ['shape',{type:'roundRect',text:'Voorstel',size:24,...box}],['background',{color:'#123ABC'}],
    ['add',{}],['add',{title:'Prognose',body:'Groei\nInvesteringen',background:'#123456'}],
  ])assert.deepEqual(parse(kind,input),{kind,...input})
  for(const type of ['rect','roundRect','ellipse','triangle','diamond','rightArrow']){
    assert.equal(parse('shape',{type,...box}).type,type)
  }
  for(const type of ['bar','column','pie','line']){
    const chart=parse('chart',{type,labels:['A','B'],values:[3,7]})
    assert.deepEqual([chart.x,chart.y,chart.w,chart.h],[8,22,84,66])
  }
  assert.equal(parse('table',{rows:matrix}).rows[1][1],'28')
  assert.equal(parse('cells',{object:3,row:1,column:2,rows:matrix}).rows[1][1],'28')
})

test('Unrecognized fields, links, literal secrets, invalid bounds and cross-slide writes are rejected',()=>{
  for(const text of ['https://invalid.example','file:///tmp/test','mailto:user','www.example.org','data:text/plain,x',
    'ftp:target','\\\\host','//host','javascript:alert(1)','＜tag＞','mail＠naam.nl','token = abc','\u202Everborgen',
    'wachtwoord: x','sk-'+'A'.repeat(20),'z'.repeat(49),'\u0000']){
    assert(!safeText(text),text)
    assert.equal(parse('text',{object:1,text}),null)
    assert.equal(parse('table',{rows:[[text]]}),null)
  }
  for(const value of ['[]','null','false','1','{}','wrong',' '.repeat(501),
    '{"object":1,"text":"\\u0068ttps://invalid.example"}','{"object":1,"text":"ok","__proto__":{}}']){
    assert.equal(parseEdit('text',value),null)
  }
  for(const [kind,data] of [
    ['constructor',{}],['undo',{}],['inspect',{mode:'notes'}],['inspect',{mode:'find',query:''}],
    ['inspect',{mode:'text',offset:9000}],['inspect',{mode:'slides',start:0}],['select',{slide:1.5}],
    ['select',{slide:'2'}],['select',{slide:2,object:0}],['text',{object:2,text:'A',slide:2}],
    ['replace',{object:2,find:'',replace:'x'}],['selection',{object:2,text:'abc'}],
    ['style',{object:1}],['style',{object:1,bold:1}],['style',{object:1,size:97}],
    ['style',{object:1,color:'rgb(1,2,3)'}],['style',{object:1,align:'__proto__'}],
    ['arrange',{objects:[1,1],align:'top'}],['arrange',{objects:[1,2],align:'distributeY'}],
    ['position',{object:1,...box,x:-1}],['position',{object:1,...box,w:91}],
    ['shape',{type:'text',...box}],['shape',{type:'rect',...box,x:'20'}],
    ['shape',{type:'url',...box}],['shape',{type:'rect',...box,script:'x'}],
    ['background',{image:'https://invalid.example'}],['add',{notes:'private'}],['add',{title:'abc\ndef'}],
    ['chart',{type:'constructor',labels:['A','B'],values:[3,7]}],
    ['chart',{type:'pie',labels:['A','B'],values:[-1,2]}],
    ['chart',{type:'pie',labels:['A','B'],values:[0,0]}],
    ['chart',{type:'bar',labels:['=SUM(A1)','B'],values:[1,2]}],
    ['chart',{type:'line',labels:['A'],values:[1,2]}],
    ['chart',{type:'line',labels:['A','B'],values:['1',2]}],
    ['table',{rows:[['A'],['B',2]]}],['table',{rows:[['B',true]]}],['table',{rows:[Array(9).fill('a')]}],
    ['table',{rows:Array(13).fill(['a'])}],['cells',{object:1,row:0,column:1,rows:matrix}],
  ])assert.equal(parse(kind,data),null,kind+' '+JSON.stringify(data))
})

const line=(...pieces)=>({text:pieces.join(''),runs:pieces.map((text,run)=>({run,text}))})
test('Literal replacements preserve the text of unaffected runs and target the exact selected occurrence',()=>{
  const item={lines:[line('Jaar','omzet',' per regio'),line('€ ', '32', ' + 32')]}
  item.text=item.lines.map(l=>l.text).join('\n')
  const cross=planText(item,{kind:'replace',find:'aromz',replace:'artotaal'})
  assert.equal(cross.text,'Jaartotaalet per regio\n€ 32 + 32')
  assert.deepEqual(cross.changes,[{run:0,value:'Jaartotaal'},{run:1,value:'et'}])
  assert.equal(planText(item,{kind:'replace',find:'32',replace:'48'}).text,'Jaaromzet per regio\n€ 48 + 48')
  const selection={kind:'selection',text:'45'}
  assert.equal(planText(item,selection),null)
  const start=item.text.lastIndexOf('32')
  assert.equal(planText(item,selection,{start,end:start+2,text:'32'}).text,'Jaaromzet per regio\n€ 32 + 45')
  assert.equal(planText(item,selection,{start,end:start+2,text:'99'}),null)
  assert.equal(planText({lines:[line('🙂x','🙂x')]},{kind:'replace',find:'🙂x',replace:'€'}).text,'€€')
  assert.equal(planText({lines:[line('x '.repeat(300))]},{kind:'replace',find:'x',replace:'y'}),null)
  assert.equal(planText({lines:[line('httpsXexample.org')]},{kind:'replace',find:'X',replace:'://'}),null)
})

test('Geometry distributes different widths using equal gaps, never moving a locked target',()=>{
  const item=(object,x,w)=>({object,bounds:{x,y:10,w,h:20},raw:{getNoMove:()=>false},d:{GetRotation:()=>0}})
  const items=[item(1,5,20),item(2,29,8),item(3,76,15)]
  const goals=align=>arrange(items,align).map(m=>m.goal.x)
  assert.deepEqual(goals('left'),[5,5,5])
  assert.deepEqual(goals('right'),[71,83,76])
  assert.deepEqual(goals('center'),[38,44,40.5])
  assert.deepEqual(goals('distributeX'),[5,46.5,76])
  assert.equal(arrange(items,'distributeY'),null)
  items[1].raw.getNoMove=()=>true
  assert.equal(arrange(items,'left'),null)
  assert.deepEqual(items.map(i=>i.bounds.x),[5,29,76])
})

test('Table edits validate the whole rectangle before touching any cell',()=>{
  const cell={GetContent:()=>({GetElementsCount:()=>1})}
  const item={type:'table',rows:[['A','B'],['x','1']],d:{GetRow:()=>({GetCell:()=>cell})}}
  const edit={row:2,column:1,rows:[['y','2']]}
  assert.deepEqual(planCells(item,edit).expected,[['A','B'],['y','2']])
  assert.equal(planCells(item,{...edit,row:3}),null)
  assert.equal(planCells(item,{...edit,column:2}),null)
  cell.GetContent=()=>({GetElementsCount:()=>2})
  assert.equal(planCells(item,edit),null)
  assert.deepEqual(item.rows,[['A','B'],['x','1']])
})

test('Confirmation requires the applied style and the actual native chart data',()=>{
  assert.equal(ink('#204060'),'#FFFFFF')
  assert.equal(ink('#FFFFFF'),'#13283F')
  const pr={Color:{r:32,g:42,b:52}}
  const run={Run:{Pr:pr},GetFontSize:()=>48,GetBold:()=>true,GetItalic:()=>false}
  const shape={lines:[{para:{GetJc:()=>'center'},runs:[{run,text:'A'}]}]}
  const style={bold:true,italic:false,align:'center',size:24,color:'#202A34'}
  assert(matchesStyle(shape,style))
  pr.Color.b++
  assert(!matchesStyle(shape,style))
  const edit={kind:'chart',type:'column',labels:['A','B'],values:[3,7],title:'Sales',...box}
  const pts=values=>({pts:values.map(val=>({val}))})
  const series={cat:{strRef:{strCache:pts(edit.labels)}},val:{numRef:{numCache:pts(edit.values)}}}
  const item={type:'chart',bounds:box,d:{GetChartType:()=>'bar',GetTitle:()=>'Sales\r\n',Chart:{getAllSeries:()=>[series]}}}
  assert(matchesVisual(item,edit))
  series.val.numRef.numCache.pts[1].val=8
  assert(!matchesVisual(item,edit))
})
