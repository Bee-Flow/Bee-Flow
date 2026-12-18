// SPDX-License-Identifier: AGPL-3.0-or-later
// node --test tests/bee-excel.mjs && node tests/bee-documents.mjs --excel-only
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseEdit,rectangle} from '../integrations/eurooffice/onespace-excel/operations.js'
import {applyInEditor,snapshot,verify} from '../integrations/eurooffice/onespace-excel/workbook.js'

test('Excel accepts only local A1 coordinates and bounded rectangular assignments',()=>{
  assert.equal(rectangle('xfd1048576').ref,'XFD1048576')
  for(const ref of ['A0','XFE9','1:1','A:A','A1048577','B2:A1','A2:B1','A1,B2','Sheet2!J17','[Book]A1','A1:B2:C3','A01']){
    assert.equal(rectangle(ref),null,ref)
  }
  assert.equal(parseEdit('selection','Proef','J17').value,'Proef')
  assert.equal(parseEdit('selection','J17=Proef','J17').value,'Proef')
  assert.equal(parseEdit('selection','A1=Proef','J17'),null)
  assert.equal(parseEdit('selection','Test','F17:J32').ref,'F17:J32')
  assert.equal(parseEdit('write','j17 = Open = klaar').value,'Open = klaar')
  assert.deepEqual(parseEdit('write','A1:B2=[["Naam","Aantal"],["Peer",3]]').value,[['Naam','Aantal'],['Peer','3']])
  assert.deepEqual(parseEdit('write','B2:B3=[20,30]').value,[['20'],['30']])
  assert.equal(parseEdit('write','A1:B2=[["Peer",3]]'),null)
  assert.equal(parseEdit('write','A1:B2=[[{},2],[1,2]]'),null)
  assert.equal(parseEdit('write','A1=tekst\nB1=meer'),null)
  assert.equal(parseEdit('write','A1=1'+'x'.repeat(500)),null)
  assert.equal(parseEdit('clear','A1:Z100'),null)
  assert.equal(parseEdit('clear','A1=Test'),null)
  assert.equal(parseEdit('select','A1:B4').ref,'A1:B4')
  assert.deepEqual(parseEdit('style','A1:B1=bold,fill #17694D,text #ffffff').format,
    {bold:true,fill:0x17694d,text:0xffffff})
  assert.equal(parseEdit('style','A1:B1=bold,unknown'),null)
})

test('Excel formulas are numeric expressions, including localised sums, never external calls',()=>{
  for(const [input,expected] of [
    ['B4=SOM(B2:B3)','=SUM(B2:B3)'],['C2=A2 * B2','=A2*B2'],
    ['D4==ROUND(AVERAGE($B$2:B3);2)','=ROUND(AVERAGE($B$2:B3),2)'],
    ['C1=(2+3)*5%','=(2+3)*5%'],
  ])assert.equal(parseEdit('formula',input).value,expected)
  for(const formula of ['SUM(A1:A5)','A1','1+','SOM(A2:A3','SUM(A2:A1048576)','XFE3',
    'Sheet2!A1','FUTURE(1)','WEBSERVICE(A2)','INDIRECT(B2)','HYPERLINK("file")','ABC','[Other]Sheet1!A2','1+2;3','3,4']){
    assert.equal(parseEdit('formula','A1='+formula),null,formula)
    assert.equal(parseEdit('write','A1=='+formula),null,formula)
    assert.equal(parseEdit('selection','='+formula,'A1'),null,formula)
  }
  assert.equal(parseEdit('write','A1:B1=[1,"=INDIRECT(A1)"]'),null)
  assert.equal(parseEdit('write','A1:B1=["a","\\u003dINDIRECT(A1)"]'),null)
  assert.equal(parseEdit('selection','-12.5','A5').value,'-12.5')
})

function workbook(){
  const editor={documentTitle:'test.xlsx',canEdit:()=>true,isLongAction:()=>false,asc_getCellEditMode:()=>false}
  const cells=new Map([['J17','oud'],['J18','geheim'],['J19','https://invalid.example'],['J20','ok']])
  const ws={workbook:{oApi:editor},getRowHidden:r=>r===17,getColHidden:()=>false,
    getSheetProtection:()=>false,isUserProtectedRangesIntersection:()=>false,getMergedByRange:()=>({all:[]})}
  const cell=ref=>({
    GetAddress:()=>ref,GetText:()=>cells.get(ref),GetValue2:()=>cells.get(ref),
    GetAreas:()=>({GetCount:()=>1}),SetValue:value=>{cells.set(ref,value);return true},
    range:{isFormula:()=>false,bbox:{c1:9,c2:9,r1:16,r2:16}},
  })
  const sheet={worksheet:ws,GetName:()=>'Sheet1',GetIndex:()=>0,GetVisible:()=>true,
    GetSelection:()=>cell('J17'),GetActiveCell:()=>cell('J17'),GetRange:cell,
    GetRangeByNumber:(r,c)=>cell(String.fromCharCode(c+65)+(r+1))}
  const api={GetActiveSheet:()=>sheet}
  const request={name:editor.documentTitle,sheet:'Sheet1',index:0,ref:'J17',active:'J17',edit:parseEdit('selection','Proef','J17')}
  return {api,editor,ws,sheet,cells,request}
}

test('Excel reports displayed selection only, without hidden or sensitive values',()=>{
  const {editor,api,sheet}=workbook()
  sheet.GetSelection=()=>sheet.GetRange('J17:J20')
  const view=snapshot(editor,api)
  assert.deepEqual(view.values,['J17 = oud','J20 = ok'])
  assert.equal(view.partial,true)
  editor.asc_getCellEditMode=()=>true
  assert.equal(snapshot(editor,api).canEdit,false)
  assert.equal(snapshot(editor,api).values.length,0)
})

test('Excel checks the displayed target again inside the editor and verifies the result',()=>{
  const {editor,api,ws,cells,request}=workbook()
  for(const stale of [{name:'ander.xlsx'},{index:1},{sheet:'Andere'},{ref:'A1'},{active:'A1'}]){
    assert.equal(applyInEditor(api,{...request,...stale}),false)
  }
  for(const [obj,method,blocked] of [[editor,'canEdit',false],[editor,'asc_getCellEditMode',true],
    [ws,'getRowHidden',true],[ws,'getColHidden',true],[ws,'getSheetProtection',true],
    [ws,'isUserProtectedRangesIntersection',true],[ws,'getMergedByRange',{all:[{}]}]]){
    const original=obj[method]
    obj[method]=()=>blocked
    assert.equal(applyInEditor(api,request),false)
    obj[method]=original
  }
  assert.equal(cells.get('J17'),'oud')
  assert.equal(verify(api,request),false)
  assert.equal(applyInEditor(api,request),true)
  assert.equal(verify(api,request),true)
  cells.set('J17','gewijzigd')
  assert.equal(verify(api,request),false)
})
