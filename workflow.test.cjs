/* Node's built-in test runner; Apps Script APIs mocked, no internet needed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','workflow.gs'),'utf8');
function runtime(){
  const props = new Map(), sheets = new Map(), sleeps=[], calls=[];
  let locked=false, forceBusy=false, responses=[], nextId=0;
  const p={getProperty:k=>props.has(k)?props.get(k):null,setProperty:(k,v)=>props.set(k,String(v))};
  class Sheet {
    constructor(name){this.name=name;this.data=[];this.max=100;this.cols=30;}
    getLastRow(){let n=this.data.length;while(n&&!this.data[n-1].some(v=>v!==''&&v!==undefined))n--;return n;}
    getLastColumn(){return Math.max(0,...this.data.map(r=>r.reduce((n,v,i)=>v!==''&&v!==undefined?i+1:n,0)));}
    getMaxRows(){return this.max;}
    getMaxColumns(){return this.cols;}
    insertRowsAfter(_,n){this.max+=n;}
    insertColumnsAfter(_,n){this.cols+=n;}
    setFrozenRows(){}
    getRange(r,c,h,w){
      const s=this;
      const range={
        setValues(rows){for(let i=0;i<h;i++){s.data[r+i-1]??=[];for(let j=0;j<w;j++)s.data[r+i-1][c+j-1]=rows[i][j];}return range;},
        getDisplayValues(){return Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>String(s.data[r+i-1]?.[c+j-1]??'')));},
        getFormulas(){return Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>String(s.data[r+i-1]?.[c+j-1]??'').startsWith('=')?String(s.data[r+i-1][c+j-1]):''));},
        clearContent(){for(let i=0;i<h;i++)for(let j=0;j<w;j++)if(s.data[r+i-1])s.data[r+i-1][c+j-1]='';return range;},
        setBackground(){return range;},setFontColor(){return range;},setFontWeight(){return range;}
      };return range;
    }
  }
  const ss={getSheetByName:n=>sheets.get(n)||null,insertSheet:n=>{const s=new Sheet(n);sheets.set(n,s);return s;},getUrl:()=> 'https://example.test/synthetic-sheet'};
  const context=vm.createContext({console:{log(){},warn(){},error(){}},
    PropertiesService:{getScriptProperties:()=>p},
    LockService:{getScriptLock:()=>({tryLock(){if(forceBusy||locked)return false;locked=true;return true;},releaseLock(){assert.equal(locked,true);locked=false;}})},
    SpreadsheetApp:{getActiveSpreadsheet:()=>ss,openById:()=>ss,flush(){}},
    Utilities:{getUuid:()=> 'RUN-'+(++nextId),sleep:ms=>sleeps.push(ms)},
    UrlFetchApp:{fetch(url,opts){calls.push({url,opts});const r=responses.shift()||{code:200,body:'{"status":"verified"}'};if(r.error)throw Error(r.error);return {getResponseCode:()=>r.code,getContentText:()=>r.body||'',getAllHeaders:()=>r.headers||{}};}}
  });
  vm.runInContext(source,context);
  return {props,sheets,sleeps,calls,p,run:code=>vm.runInContext(code,context),setResponses:r=>{responses=r;},setBusy:b=>{forceBusy=b;},isLocked:()=>locked};
}
test('20 internal pure-logic assertions',()=>{assert.equal(runtime().run('runLogicTests().passed'),20);});
test('demo creates tabs, routes 18 rows, rerun replaces snapshots and appends logs',()=>{
  const x=runtime(); const a=x.run('runTestPipeline()');
  assert.equal(a.status,'SUCCESS');assert.equal(a.rows,18);assert.equal(a.clean,9);assert.equal(a.review,9);
  assert.equal(x.sheets.get('Raw_Sample_Leads').getLastRow(),19);
  assert.equal(x.sheets.get('Leads_Master').getLastRow(),2);
  assert.equal(x.sheets.get('Clean_Leads').getLastRow(),10);
  assert.equal(x.sheets.get('Review_Needed').getLastRow(),10);
  assert.equal(x.sheets.get('Outreach_Pitch_Brief').getLastRow(),6);
  const snapshot=JSON.stringify(x.sheets.get('Clean_Leads').data);
  assert.equal(x.run('runTestPipeline().status'),'SUCCESS');
  assert.equal(JSON.stringify(x.sheets.get('Clean_Leads').data),snapshot);
  assert.equal(x.sheets.get('Run_Logs').getLastRow(),3);
  assert.equal(JSON.parse(x.props.get('WF_DAILY_COUNTS')).runs,2);
  assert.equal(x.calls.length,0);assert.equal(x.isLocked(),false);
});
test('empty source snapshot clears stale output without re-seeding configured run',()=>{
  const x=runtime();x.run('runTestPipeline()');
  x.sheets.get('Raw_Sample_Leads').getRange(2,1,18,10).clearContent();
  assert.equal(x.run('runPipeline().rows'),0);
  assert.equal(x.sheets.get('Clean_Leads').getLastRow(),1);
  assert.equal(x.sheets.get('Review_Needed').getLastRow(),1);
});
test('run cap logs skipped run and does not overwrite existing output',()=>{
  const x=runtime();x.props.set('WF_MAX_DAILY_RUNS','1');x.run('runTestPipeline()');
  assert.equal(x.run('runPipeline().status'),'SKIPPED_QUOTA');
  assert.equal(x.sheets.get('Clean_Leads').getLastRow(),10);
  assert.equal(x.sheets.get('Run_Logs').data[2][3],'SKIPPED_QUOTA');
  assert.equal(x.isLocked(),false);
});
test('busy lock returns without mutation',()=>{
  const x=runtime();x.setBusy(true);assert.equal(x.run('runPipeline().status'),'BUSY');assert.equal(x.sheets.size,0);
});
test('429/503 retry with backoff, count every attempt, then defer at cap',()=>{
  const x=runtime();x.run('setupDemo()');
  x.props.set('WF_LOOKUP_URL','https://mock.example/lookup');
  x.props.set('WF_LOOKUP_API_KEY','test-only');
  x.props.set('WF_MAX_DAILY_FETCHES','3');
  x.setResponses([{code:429},{code:503},{code:200,body:'{"status":"verified"}'}]);
  assert.equal(x.run('runPipeline().status'),'SUCCESS');
  assert.deepEqual(x.sleeps,[1000,2000]);assert.equal(x.calls.length,3);
  assert.equal(JSON.parse(x.props.get('WF_DAILY_COUNTS')).fetches,3);
  const data=x.sheets.get('Clean_Leads').data;
  assert.equal(data[1][15],'DOMAIN_VERIFIED_BY_PROVIDER');
  assert.equal(data[2][15],'DEFERRED_QUOTA');
  assert.equal(x.calls[0].url,'https://mock.example/lookup?domain=northstar.example');
  assert.equal(x.calls[0].opts.followRedirects,false);
  assert.equal(x.calls[0].opts.headers.Authorization,'Bearer test-only');
  assert.ok(!JSON.stringify(x.sheets.get('Run_Logs').data).includes('test-only'));
});
test('permanent HTTP 401 never retries; malformed payload safely deferred',()=>{
  const x=runtime();x.run('setupDemo()');x.props.set('WF_LOOKUP_URL','https://mock.example/lookup');
  x.setResponses([{code:401},{code:200,body:'bad json'}]);x.run('runPipeline()');
  const data=x.sheets.get('Clean_Leads').data;
  assert.equal(data[1][15],'DEFERRED_HTTP_401');
  assert.equal(data[2][15],'DEFERRED_BAD_RESPONSE');
  assert.equal(x.sleeps.length,0);
});
test('Retry-After above local wait bound defers',()=>{
  const x=runtime();x.run('setupDemo()');x.props.set('WF_LOOKUP_URL','https://mock.example/lookup');
  x.setResponses([{code:429,headers:{'Retry-After':'120'}}]);x.run('runPipeline()');
  assert.equal(x.sheets.get('Clean_Leads').data[1][15],'DEFERRED_RETRY_AFTER');
  assert.equal(x.sleeps.length,0);
});
test('input formulas and malformed master fail safely; existing snapshot retained',()=>{
  const x=runtime();x.run('runTestPipeline()');
  x.sheets.get('Raw_Sample_Leads').data[1][1]='=1+1';
  assert.equal(x.run('runPipeline().detail'),'INPUT_FORMULAS');
  assert.equal(x.sheets.get('Clean_Leads').getLastRow(),10);
  x.sheets.get('Raw_Sample_Leads').data[1][1]='Northstar Learning';
  x.sheets.get('Leads_Master').data[1][3]='not-an-email';
  assert.equal(x.run('runPipeline().detail'),'MASTER_INVALID_OR_DUPLICATE');
  assert.equal(x.isLocked(),false);
});
test('daily counters reset for new UTC day',()=>{
  const x=runtime();x.props.set('WF_DAILY_COUNTS','{"day":"2000-01-01","runs":20,"fetches":50}');
  x.run('runTestPipeline()');assert.equal(JSON.parse(x.props.get('WF_DAILY_COUNTS')).runs,1);
});
test('invalid URL and schema fail closed',()=>{
  const x=runtime();x.run('runTestPipeline()');
  x.props.set('WF_LOOKUP_URL','http://mock.example/lookup');
  assert.equal(x.run('runPipeline().detail'),'INVALID_HTTPS_LOOKUP_URL');
  x.props.delete('WF_LOOKUP_URL');
  x.sheets.get('Raw_Sample_Leads').data[0][1]='Wrong_Header';
  assert.equal(x.run('runPipeline().detail'),'SCHEMA_MISMATCH');
});
test('repeated domain is fetched only once even for distinct companies',()=>{
  const x=runtime();x.run('setupDemo()');
  x.sheets.get('Raw_Sample_Leads').data.push(['L019','Another Company','Ops','ops2@northstar.example','northstar.example','msme',20,'high','manual workflows','Synthetic']);
  x.props.set('WF_LOOKUP_URL','https://mock.example/lookup');
  const r=x.run('runPipeline()');assert.equal(r.clean,10);
  assert.equal(x.calls.filter(c=>c.url.endsWith('northstar.example')).length,1);
});
test('time budget, transport failures and provider result handling',()=>{
  const x=runtime();
  assert.equal(x.run("verifyDomain_('a.example',{endpoint:'https://mock.example',fetchCap:3},PropertiesService.getScriptProperties(),{day:'x',fetches:0},Date.now()-1)"),'DEFERRED_TIME');
  x.setResponses([{error:'secret failure'},{error:'secret failure'},{error:'secret failure'}]);
  assert.equal(x.run("verifyDomain_('a.example',{endpoint:'https://mock.example',fetchCap:3},PropertiesService.getScriptProperties(),{day:'x',fetches:0},Date.now()+90000)"),'DEFERRED_RETRIES');
  assert.equal(x.calls.length,3);
});
