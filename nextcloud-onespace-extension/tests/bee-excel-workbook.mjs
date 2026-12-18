// SPDX-License-Identifier: AGPL-3.0-or-later
// node --test tests/bee-excel*.mjs
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepareEdit} from '../integrations/eurooffice/onespace-excel/edits.js'
import {inspectSheet} from '../integrations/eurooffice/onespace-excel/inspect.js'
import {rectangle,columnName} from '../integrations/eurooffice/onespace-excel/operations.js'
import {applyInEditor} from '../integrations/eurooffice/onespace-excel/workbook.js'

// A sparse worksheet. The iterator follows the editor's visible-row option.
// Tests fail if an aggregate materialises every cell by address.
function book(){
  let reads=0,active
  function tab(name,index,entries,rows,cols,visible=true){
    const hiddenRows=new Set(),hiddenColumns=new Set()
    const worksheet={
      cellsByColRowsCount:rows,getColDataLength:()=>cols,getRowHidden:r=>hiddenRows.has(r),getColHidden:c=>hiddenColumns.has(c),
      isUserProtectedRangesIntersection:()=>false,getSheetProtection:()=>false,TableParts:[],
    }
    const items=new Map(entries)
    const sheet={
      worksheet,hiddenRows,hiddenColumns,GetName:()=>name,GetIndex:()=>index,GetVisible:()=>visible,
      GetRangeByNumber(r,c){
        reads++
        return {GetText:()=>items.get(columnName(c+1)+(r+1)),range:{bbox:{r1:r,c1:c,r2:r,c2:c}}}
      },
      GetRange(ref){
        const {from,to}=rectangle(ref)
        return {range:{bbox:{r1:from.row-1,r2:to.row-1,c1:from.col-1,c2:to.col-1},
          _foreachNoEmpty(visit,unused,skipHidden){
            for(const [key,value] of items){
              const {from:{row,col}}=rectangle(key)
              if(row<from.row||row>to.row||col<from.col||col>to.col||skipHidden&&hiddenRows.has(row-1))continue
              if(visit({isNullText:()=>false,getValueWithoutFormat:()=>String(value),getNumberValue:()=>value,
                getType:()=>typeof value==='number'?0:1},row-1,col-1))break
            }
          }}}
      },
    }
    return sheet
  }
  const rows=[['A1','Class'],['B1','Cost'],['C1','Excluded']]
  for(let i=1;i<=10000;i++){
    rows.push(['A'+(i+1),i%2?'Odd':'Even'],['B'+(i+1),i])
  }
  rows.push(['A10002','Secret row'],['B10002',90000],['C10002','TEST HIDDEN'])
  const data=tab('Data',0,rows,10002,3)
  data.hiddenRows.add(10001)
  data.hiddenColumns.add(2)
  const report=tab('My report',1,[],1,1)
  const hidden=tab('Hidden tab',2,[['A1','Private']],1,1,false)
  const tabs=[data,report,hidden]
  active=data
  const api={GetActiveSheet:()=>active,GetSheets:()=>tabs,GetSheet:key=>tabs.find(t=>t.GetName()===key)??null}
  const inspect=query=>inspectSheet(api,active,query)
  const edit=(kind,value,view={})=>prepareEdit(api,kind,typeof value==='string'?value:
    JSON.stringify(value).replaceAll('<','\\u003c').replaceAll('>','\\u003e'),
    {sheet:active.GetName(),index:active.GetIndex(),ref:'A1',...view})
  return {api,data,report,inspect,edit,select:sheet=>{active=sheet},reads:()=>reads}
}

test('Excel reads a bounded page, searches by range, and aggregates 10,000 rows inside the editor',()=>{
  const {inspect,reads}=book()
  const summary=inspect({view:'summary'})
  assert.equal(summary[0],'Visible sheets 2')
  assert.match(summary.join(' '),/Data \| A1:C10002/)
  assert.doesNotMatch(summary.join(' '),/Excluded|Hidden tab/)
  const totals=inspect({view:'totals',range:'B:C'})
  assert.equal(totals.length,2)
  assert.match(totals[1],/numeric=10000 sum=50005000 min=1 max=10000 avg=5000.5/)
  assert.ok(reads()<5)
  const grouped=inspect({view:'group',range:'A2:B10002',groupBy:'A',valueColumn:'B'})
  assert.equal(grouped.length,3)
  assert.match(grouped[1],/Odd .*numeric=5000 sum=25000000/)
  assert.match(grouped[2],/Even .*numeric=5000 sum=25005000/)
  assert.deepEqual(inspect({view:'find',range:'B:B',query:'10000'}).slice(1),['B10001 = 10000'])
  assert.equal(inspect({view:'find',query:'TEST HIDDEN'}).length,1)
  const first=inspect({view:'cells',range:'B2:B10002'})
  assert.equal(first.length,22)
  assert.equal(first.at(-1),'nextCursor=20')
  assert.equal(inspect({view:'cells',range:'B2:B10002',cursor:20})[1],'B22 = 21')
})

test('Excel groups on a different visible tab without overwriting destination cells or inspecting a protected source',()=>{
  const {edit,select,report,data,inspect}=book()
  select(report)
  const op={sourceSheet:'Data',range:'A2:B10002',groupBy:'A',valueColumn:'B',anchor:'D5',headers:['Class','Total']}
  assert.deepEqual(edit('summarize',op),{kind:'write',ref:'D5:E7',onlyEmpty:true,
    value:[['Class','Total'],['Odd','25000000'],['Even','25005000']]})
  assert.equal(edit('summarize',{...op,sourceSheet:'Hidden tab'}),null)
  assert.equal(edit('summarize',{...op,groupBy:'C'}),null)
  assert.equal(edit('summarize',{...op,headers:['=A1','Total']}),null)
  data.worksheet.getSheetProtection=()=>true
  assert.equal(edit('summarize',op),null)
  select(data)
  assert.equal(inspect({view:'cells'}),null)
})

test('Excel supports lookup and conditional formulas, relative fills, whole columns and explicit sources',()=>{
  const {edit,select,report}=book()
  const fill=edit('fill',{range:'E2:E10001',formula:'=ALS(B2>=5000;B2*0.1;0)',numberFormat:'euro'})
  assert.equal(fill.value,'=IF(B2>=5000,B2*0.1,0)')
  assert.equal(fill.rows,10000)
  assert.deepEqual(fill.sources[0],{sheet:'Data',ref:'B2:B10001'})
  assert.equal(edit('fill',{range:'E2:E10001',formula:'=$E$45+1'}),null)
  assert.equal(edit('fill',{range:'E2:E100002',formula:'=B2*2'}),null)
  select(report)
  const result=edit('cells',{cells:{B2:{formula:'=VERT.ZOEKEN("Odd";Data!A2:B10001;2;ONWAAR)'},
    B3:{formula:'=SUM(Data!B:B)'},B4:{formula:'=AANTAL.ALS(Data!B2:B10001;">=5000")'},B5:{date:'2026-02-28'}}})
  assert.deepEqual(result.list.map(item=>item.value),[
    '=VLOOKUP("Odd",\'Data\'!A2:B10001,2,FALSE)',"=SUM('Data'!B:B)",'=COUNTIF(\'Data\'!B2:B10001,">=5000")','=DATE(2026,2,28)'])
  assert.deepEqual(result.sources[1],{sheet:'Data',ref:'B1:B1048576'})
  assert.equal(edit('cells',{cells:{A1:{date:'2026-02-29'}}}),null)
  for(const formula of ["='Hidden tab'!A1",'=SUM(B:B)','=WEBSERVICE(A1)','=INDIRECT(A1)','=A1<>','=[External]Sheet!A1',
    '=HYPERLINK("https://example.invalid")','=IF(A1=1,"<html>","bad")','=SUM(B3:A2)']){
    assert.equal(edit('cells',{cells:{B2:{formula}}}),null,formula)
  }
  assert.equal(edit('cells',{cells:{B2:'<script>'}}),null)
})

test('Excel validates tab changes, rejects stale bindings, and checks hidden formula sources inside the final command',()=>{
  const {api,select,report,data,edit}=book()
  assert.equal(edit('switch','Hidden tab'),null)
  assert.equal(edit('switch','My report').name,'My report')
  assert.equal(edit('add','Data'),null)
  assert.equal(edit('add','Report/unsafe'),null)
  assert.equal(edit('rename','Q1').name,'Q1')
  assert.equal(edit('add','Q1',{index:1}),null)
  select(report)
  const action=edit('cells',{cells:{A1:{formula:'=SUM(Data!B:B)'}}})
  const editor={documentTitle:'book.xlsx',canEdit:()=>true,asc_getCellEditMode:()=>false,asc_isProtectedWorkbook:()=>false}
  report.worksheet.workbook={oApi:editor}
  report.GetSelection=report.GetActiveCell=()=>({GetAddress:()=>'A1',GetAreas:()=>({GetCount:()=>1})})
  data.worksheet.getMergedByRange=()=>({all:[]})
  let accessed=false
  report.GetRange=()=>{accessed=true;throw Error('Target touched before validation')}
  assert.equal(applyInEditor(api,{name:'book.xlsx',index:1,ref:'A1',active:'A1',sheet:'My report',edit:action}),false)
  assert.equal(accessed,false)
})



test('Excel generates exactly the requested demo rows in the editor, plus headers in a new range',()=>{
  const {edit,select,report,data}=book()
  select(report)
  const crm={template:'crm',count:30,language:'nl'}
  const result=edit('sample',crm)
  assert.equal(result.onlyEmpty,true)
  assert.equal(result.ref,'A1:I31')
  assert.equal(result.sample.header,'A1:I1')
  assert.equal(result.value.length,31)
  assert.equal(result.value[0][1],'Bedrijf')
  assert.equal(new Set(result.value.slice(1).map(row=>row[0])).size,30)
  for(const row of result.value.slice(1)){
    assert.equal(row.length,9)
    assert.match(row[3],/^demo\d+@example\.invalid$/)
    assert.ok(Number(row[6])>0)
    assert.match(row[8],/^\d{4}-\d\d-\d\d$/)
  }
  for(const [template,ref] of [['sales','C2:J32'],['products','C2:G32'],['team','C2:H32']]){
    const sample=edit('sample',{...crm,language:'en',anchor:'C2',template})
    assert.equal(sample.ref,ref)
    assert.equal(sample.onlyEmpty,true)
    assert.equal(sample.value.length,31)
  }
  assert.equal(edit('sample',{...crm,count:2000}).value.length,2001)
  for(const invalid of [{count:0},{count:1.5},{count:'30'},{count:2001},{template:'__proto__'},
    {anchor:'A1:A1'},{anchor:'XFD3'},{anchor:'A1048575'},{language:'xx'},{rows:[['example']]}]){
    assert.equal(edit('sample',{...crm,...invalid}),null)
  }
  select(data)
  const appended=edit('sample',crm)
  assert.equal(appended.ref,'A10003:I10033')
  assert.deepEqual(appended.sample.widths.slice(0,4),[0,0,0,32])
})

test('phone literals are accepted without accepting an expression, email or external link',()=>{
  const {edit}=book()
  for(const value of ['+31 6 00000001','0612345678']){
    assert.equal(edit('write','A1='+value)?.value,value)
  }
  for(const value of ['+31+2','+31 6 * 5','+SUM(1,2)','test@example.invalid','https://example.invalid']){
    assert.equal(edit('write','A1='+value),null,value)
  }
})
