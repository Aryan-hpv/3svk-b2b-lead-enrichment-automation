/**
 * 3SVK Week 1 | TSK-DCF9295F | B2B lead staging and verification funnel.
 * Bound Google Sheets Apps Script (V8). No paid APIs required.
 * Raw and master data are never overwritten by the pipeline.
 * Outputs are replaceable staging snapshots, not a CRM or certificate issuer.
 */


const WF = Object.freeze({
  raw: 'Raw_Sample_Leads', master: 'Leads_Master', clean: 'Clean_Leads',
  review: 'Review_Needed', logs: 'Run_Logs', pitch: 'Outreach_Pitch_Brief',
  mapping: 'Verification_Mapping', maxRows: 2000, maxRuns: 20,
  maxFetch: 50, maxRuntimeMs: 240000, retries: 3,
  freeMail: ['gmail.com','googlemail.com','yahoo.com','yahoo.co.in','outlook.com',
    'hotmail.com','live.com','icloud.com','aol.com','proton.me','protonmail.com','gmx.com','mail.com','rediffmail.com'],
  // Deliberately conservative local suffix list; see README.
  multiSuffix: ['co.in','org.in','net.in','ac.in','edu.in','gov.in','co.uk',
    'org.uk','ac.uk','com.au','net.au','org.au','co.nz','co.jp','com.br','com.sg','co.za'],
  types: {'edtech': 30, 'college': 30, 'msme': 30, 'saas': 30, 'training': 30, 'workshop sponsor': 30, 'other': 10},
  rawHeader: ['Lead_ID','Company','Contact_Role','Email','Website','Organization_Type',
    'Team_Size','Automation_Readiness','Signal','Source'],
  outHeader: ['Lead_ID','Company','Contact_Role','Email','Root_Domain','Company_Key',
    'Organization_Type','Team_Size','Automation_Readiness','Signal','Source','Score',
    'Tier','Routing_Status','Reason','Verification_Status'],
  logHeader: ['Timestamp_UTC','Run_ID','Mode','Status','Rows_Read','Clean','Review',
    'UTC_Day_Runs','UTC_Day_Fetch_Attempts','Duration_ms','Detail']
});

function onOpen() {
  SpreadsheetApp.getUi().createMenu('3SVK Workflow')
    .addItem('Set up synthetic demo', 'setupDemo')
    .addItem('Run test pipeline (offline)', 'runTestPipeline')
    .addItem('Run pipeline (configured)', 'runPipeline')
    .addItem('Run logic self-tests', 'runLogicTests').addToUi();
}
function spreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('WF_SPREADSHEET_ID');
  const s = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!s) throw new Error('Use a bound script or set WF_SPREADSHEET_ID.');
  return s;
}
function str_(v) { return v === null || v === undefined ? '' : String(v).normalize('NFKC').trim().replace(/\s+/g,' '); }
function label_(v) {
  return str_(v).split(' ').map(w => /^[A-Z0-9&.-]{2,6}$/.test(w) ? w :
    w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}
function companyKey_(v) {
  return str_(v).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
    .replace(/\s+(?:(?:private|pvt|limited|ltd|llp|inc|corp|corporation|llc)\s*)+$/,'').trim();
}
function validEmail_(v) {
  // Conservative ASCII business-address syntax check; no mailbox ownership proof.
  if (v.length > 254) return false;
  const parts = v.split('@');
  if (parts.length !== 2 || parts[0].length > 64 || !parts[0] ||
      parts[0].startsWith('.') || parts[0].endsWith('.') || parts[0].includes('..')) return false;
  return /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+$/.test(parts[0]) &&
    validHost_(parts[1]);
}
function validHost_(h) {
  return h.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(h);
}
function rootDomain_(value) {
  // Apps Script has no built-in public suffix list. Accept DNS host or http(s) URL.
  let h = str_(value).toLowerCase().replace(/^https?:\/\//,'').split(/[/?#]/)[0]
    .replace(/:\d+$/,'').replace(/\.$/,'');
  if (!validHost_(h)) return '';
  const p = h.split('.');
  const suffix = p.slice(-2).join('.');
  if (WF.multiSuffix.includes(suffix)) return p.length >= 3 ? p.slice(-3).join('.') : '';
  return suffix;
}
function normalize_(row) {
  const email = str_(row[3]).toLowerCase();
  const valid = validEmail_(email);
  const emailDomain = valid ? rootDomain_(email.split('@')[1]) : '';
  const free = WF.freeMail.includes(emailDomain);
  const web = str_(row[4]);
  const webRoot = rootDomain_(web);
  const webDomain = WF.freeMail.includes(webRoot) ? '' : webRoot;
  const businessEmailDomain = free ? '' : emailDomain;
  const sizeStr = str_(row[6]);
  const size = /^\d+$/.test(sizeStr) && Number(sizeStr) <= 1000000 ? Number(sizeStr) : null;
  return {
    id: str_(row[0]), company: label_(row[1]), contact: label_(row[2]), email,
    domain: webDomain || businessEmailDomain, key: companyKey_(row[1]),
    type: str_(row[5]).toLowerCase(), size,
    readiness: str_(row[7]).toLowerCase(), signal: str_(row[8]).toLowerCase(),
    source: str_(row[9]), valid, free, invalidWebsite: !!web && !webDomain,
    domainConflict: !!webDomain && !!businessEmailDomain && webDomain !== businessEmailDomain
  };
}
function domainKey_(n) { return n.domain && n.key ? n.domain + '|' + n.key : ''; }
function validation_(n) {
  const errors = [];
  if (!n.id) errors.push('MISSING_LEAD_ID');
  if (!n.company || !n.key) errors.push('MISSING_COMPANY');
  if (!n.contact) errors.push('MISSING_CONTACT_ROLE');
  if (!n.valid) errors.push(n.email ? 'INVALID_EMAIL' : 'MISSING_EMAIL');
  if (n.invalidWebsite) errors.push('INVALID_WEBSITE');
  if (!n.domain) errors.push('MISSING_BUSINESS_DOMAIN');
  if (n.domainConflict) errors.push('EMAIL_WEBSITE_DOMAIN_CONFLICT');
  if (!Object.prototype.hasOwnProperty.call(WF.types, n.type)) errors.push('UNKNOWN_ORGANIZATION_TYPE');
  if (n.size === null || n.size < 1) errors.push('INVALID_TEAM_SIZE');
  if (!['low','medium','high'].includes(n.readiness)) errors.push('INVALID_READINESS');
  if (!['workshop interest','manual workflows','partner referral','none'].includes(n.signal)) errors.push('UNKNOWN_SIGNAL');
  if (!n.source) errors.push('MISSING_SOURCE');
  return errors;
}
/** Score: org fit 0-30, size 0-25, readiness 0-30, signal 0-15. */
function scoreLead(n) {
  const org = Object.prototype.hasOwnProperty.call(WF.types,n.type) ? WF.types[n.type] : 0;
  const team = n.size >= 50 ? 25 : n.size >= 10 ? 20 : n.size >= 1 ? 10 : 0;
  const ready = ({high:30, medium:20, low:10})[n.readiness] || 0;
  const signal = ['workshop interest','manual workflows','partner referral'].includes(n.signal) ? 15 : 0;
  const score = Math.min(100, Math.max(0, org + team + (typeof ready === 'number' ? ready : 0) + signal));
  let tier = 'Partner_Referral'; // Low-fit records are research only, not sales leads.
  if (score >= 70 && (n.signal === 'workshop interest' ||
      ['training','workshop sponsor'].includes(n.type))) tier = 'Workshop_Sponsor';
  else if (score >= 60 && (['msme','saas'].includes(n.type) ||
      n.signal === 'manual workflows')) tier = 'Workflow_Audit';
  return {score, tier};
}
function index_() { return {ids:new Set(), emails:new Set(), domains:new Set()}; }
function remember_(idx,n) {
  if (n.id) idx.ids.add(n.id.toLowerCase());
  if (n.valid) idx.emails.add(n.email);
  if (domainKey_(n)) idx.domains.add(domainKey_(n));
}
function matches_(idx,n,prefix) {
  const why = [];
  if (n.id && idx.ids.has(n.id.toLowerCase())) why.push(prefix+'_LEAD_ID');
  if (n.valid && idx.emails.has(n.email)) why.push(prefix+'_EMAIL');
  if (domainKey_(n) && idx.domains.has(domainKey_(n))) why.push(prefix+'_DOMAIN_COMPANY');
  return why;
}
function output_(n, status, reasons, verification) {
  const f = scoreLead(n);
  return [n.id,n.company,n.contact,n.email,n.domain,n.key,n.type,n.size === null ? '' : n.size,
    n.readiness,n.signal,n.source,f.score,f.tier,status,reasons.join('; ') || 'NEW_VALID_RECORD',verification];
}
/** Pure routing; deterministic first valid row wins. Bad rows never reserve email/domain. */
function classify_(raw, master) {
  const existing = index_(), accepted = index_(), seenIds = new Set();
  master.forEach(row => {
    const n=normalize_(row);
    if (!n.id || !n.key || !n.valid || !n.domain || n.domainConflict ||
        matches_(existing,n,'MASTER').length) throw new Error('MASTER_INVALID_OR_DUPLICATE: fix Leads_Master before running.');
    remember_(existing,n);
  });
  const clean = [], review = [];
  raw.forEach(row => {
    const n = normalize_(row);
    const id = n.id.toLowerCase();
    const errors = validation_(n).concat(matches_(existing,n,'MASTER_DUPLICATE'),matches_(accepted,n,'BATCH_DUPLICATE'));
    if (id && seenIds.has(id) && !errors.includes('BATCH_DUPLICATE_LEAD_ID')) errors.push('BATCH_DUPLICATE_LEAD_ID');
    if (id) seenIds.add(id);
    if (errors.length) review.push(output_(n,'REVIEW',errors,'NOT_CHECKED'));
    else { remember_(accepted,n); clean.push(output_(n,'CLEAN',[],'LOCAL_SYNTAX_ONLY')); }
  });
  return {clean,review};
}
// External values can become formulas in Sheets: escape them before any write.
function safeCell_(value) {
  return typeof value === 'string' && /^[\s]*[=+\-@]/.test(value) ? "'" + value : value;
}
function writeRows_(sheet, start, rows) {
  if (!rows.length) return;
  const needed = start + rows.length - 1;
  if (needed > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), needed-sheet.getMaxRows());
  if (rows[0].length > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), rows[0].length-sheet.getMaxColumns());
  sheet.getRange(start,1,rows.length,rows[0].length).setValues(rows.map(r=>r.map(safeCell_)));
}
function tab_(ss,name,header) {
  let s = ss.getSheetByName(name);
  if (!s) s = ss.insertSheet(name);
  if (!s.getLastRow()) {
    writeRows_(s,1,[header]); s.setFrozenRows(1);
    s.getRange(1,1,1,header.length).setBackground('#17365d').setFontColor('#ffffff').setFontWeight('bold');
  }
  const h = s.getRange(1,1,1,header.length).getDisplayValues()[0];
  if (h.some((v,i)=>v!==header[i]) || s.getLastColumn()>header.length)
    throw new Error('SCHEMA_MISMATCH: '+name);
  return s;
}
function readRows_(s,header) {
  const count=s.getLastRow()-1;
  if (count>WF.maxRows) throw new Error('ROW_LIMIT: split inputs into <= '+WF.maxRows+' rows per tab.');
  if (count<=0) return [];
  const range=s.getRange(2,1,count,header.length);
  if (range.getFormulas().some(r=>r.some(Boolean))) throw new Error('INPUT_FORMULAS: paste values only.');
  return range.getDisplayValues().filter(r=>r.some(v=>str_(v)!==''));
}
function replaceRows_(s,header,rows) {
  // Preserve headers and formatting; write replacement before removing stale tail.
  const old=s.getLastRow()-1;
  writeRows_(s,2,rows);
  if (old>rows.length) s.getRange(rows.length+2,1,old-rows.length,header.length).clearContent();
}
function intProp_(p,key,defaultValue,max) {
  const raw=p.getProperty(key);
  if (raw===null || raw==='') return defaultValue;
  const v=Number(raw);
  if (!Number.isInteger(v) || v<0 || v>max) throw new Error('INVALID_PROPERTY: '+key);
  return v;
}
function dayBudget_(p,now) {
  const day=new Date(now).toISOString().slice(0,10);
  const stored=p.getProperty('WF_DAILY_COUNTS');
  const old=stored ? JSON.parse(stored) : {};
  const b=old.day===day ? old : {day,runs:0,fetches:0};
  if (!Number.isSafeInteger(b.runs)||b.runs<0||!Number.isSafeInteger(b.fetches)||b.fetches<0)
    throw new Error('INVALID_DAILY_COUNTER');
  return b;
}
function saveBudget_(p,b) { p.setProperty('WF_DAILY_COUNTS',JSON.stringify(b)); }
function config_(p,offline) {
  const endpoint=offline?'':(p.getProperty('WF_LOOKUP_URL')||'').trim();
  // Avoid accidental non-HTTPS destinations, embedded credentials or redirects.
  if (endpoint && !/^https:\/\/[a-z0-9.-]+(?::443)?(?:\/[^\s#]*)?$/i.test(endpoint))
    throw new Error('INVALID_HTTPS_LOOKUP_URL');
  return {endpoint, apiKey:endpoint?(p.getProperty('WF_LOOKUP_API_KEY')||''):'',
    runCap:intProp_(p,'WF_MAX_DAILY_RUNS',WF.maxRuns,100),
    fetchCap:intProp_(p,'WF_MAX_DAILY_FETCHES',WF.maxFetch,500)};
}
function checkTime_(deadline) { if (Date.now()>=deadline) throw new Error('TIME_BUDGET_EXHAUSTED'); }
/**
 * Optional verification integration: a read-only/idempotent GET lookup.
 * Sends ONLY organization domain; no email, contact, company key or certificate data.
 * Expected JSON {status:"verified"|"not_found"}; no PII retained.
 * Retries 429/5xx and transport errors only; local quotas count every attempt.
 */
function verifyDomain_(domain,cfg,p,b,deadline) {
  if (!cfg.endpoint) return 'LOCAL_SYNTAX_ONLY';
  if (!domain) return 'NOT_CHECKED';
  const url=cfg.endpoint+(cfg.endpoint.includes('?')?'&':'?')+'domain='+encodeURIComponent(domain);
  const headers={Accept:'application/json'};
  if(cfg.apiKey) headers.Authorization='Bearer '+cfg.apiKey;
  for(let attempt=0;attempt<WF.retries;attempt++) {
    if (b.fetches>=cfg.fetchCap) return 'DEFERRED_QUOTA';
    if (Date.now()+15000>=deadline) return 'DEFERRED_TIME';
    // Persist BEFORE fetch, so retries and failed requests count.
    b.fetches++; saveBudget_(p,b);
    let response, code=0, retry=false;
    try {
      response=UrlFetchApp.fetch(url,{method:'get',headers,muteHttpExceptions:true,followRedirects:false});
      code=response.getResponseCode();
      if (code>=200 && code<300) {
        try {
          const data=JSON.parse(response.getContentText());
          if(data.status==='verified') return 'DOMAIN_VERIFIED_BY_PROVIDER';
          if(data.status==='not_found') return 'DOMAIN_NOT_FOUND';
          return 'DEFERRED_BAD_RESPONSE';
        } catch (_) { return 'DEFERRED_BAD_RESPONSE'; }
      }
      retry=code===429 || (code>=500 && code<=599);
      if(!retry) return 'DEFERRED_HTTP_'+code;
    } catch (_) { retry=true; } // Never log URL, secrets, provider payload or exception text.
    if(retry && attempt<WF.retries-1) {
      let pause=1000*Math.pow(2,attempt);
      // Honor numeric Retry-After; postpone large delays rather than retry too early.
      if(response && typeof response.getAllHeaders==='function') {
        const hs=response.getAllHeaders();
        const key=Object.keys(hs).find(k=>k.toLowerCase()==='retry-after');
        if(key) {
          const value=String(hs[key]);
          const ms=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-Date.now();
          if(!Number.isFinite(ms)||ms>10000) return 'DEFERRED_RETRY_AFTER';
          pause=Math.max(pause,ms);
        }
      }
      if(Date.now()+pause+15000>=deadline) return 'DEFERRED_TIME';
      Utilities.sleep(pause);
    }
  }
  return 'DEFERRED_RETRIES';
}
function log_(s,logRow) { writeRows_(s,s.getLastRow()+1,[logRow]); }
function execute_(offline) {
  const started=Date.now(), deadline=started+WF.maxRuntimeMs;
  const runId=Utilities.getUuid(), mode=offline?'OFFLINE_TEST':'CONFIGURED';
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(5000)) { console.warn('BUSY: pipeline already running; retry later.'); return {status:'BUSY'}; }
  let logs, budget={runs:0,fetches:0}, status='FAILED', detail='UNEXPECTED_ERROR', rows=0, clean=0, review=0;
  try {
    const ss=spreadsheet_(), p=PropertiesService.getScriptProperties();
    logs=tab_(ss,WF.logs,WF.logHeader);
    const cfg=config_(p,offline);
    budget=dayBudget_(p,started);
    if (budget.runs>=cfg.runCap) {
      status='SKIPPED_QUOTA'; detail='DAILY_RUN_CAP'; return {status};
    }
    budget.runs++; saveBudget_(p,budget);
    const raw=readRows_(tab_(ss,WF.raw,WF.rawHeader),WF.rawHeader);
    const master=readRows_(tab_(ss,WF.master,WF.rawHeader),WF.rawHeader);
    const cleanTab=tab_(ss,WF.clean,WF.outHeader), reviewTab=tab_(ss,WF.review,WF.outHeader);
    rows=raw.length;
    const result=classify_(raw,master), cache=new Map();
    // Check once per domain per run; no network calls in offline test runner.
    if(cfg.endpoint) result.clean.forEach(r=>{
      if(!cache.has(r[4])) cache.set(r[4],verifyDomain_(r[4],cfg,p,budget,deadline));
      r[15]=cache.get(r[4]);
    });
    checkTime_(deadline);
    // Provider failures remain visible as deferred verification; staging != approval.
    clean=result.clean.length; review=result.review.length;
    replaceRows_(cleanTab,WF.outHeader,result.clean);
    replaceRows_(reviewTab,WF.outHeader,result.review);
    SpreadsheetApp.flush();
    status='SUCCESS'; detail=cfg.endpoint?'STAGING_COMPLETE_PROVIDER_STATUS_ONLY':'STAGING_COMPLETE_OFFLINE';
    return {status,rows,clean,review};
  } catch(err) {
    // Only known local diagnostics may enter logs. Avoid exposing secrets or input PII.
    const message=String(err && err.message||'');
    detail=/^(?:MASTER_INVALID_OR_DUPLICATE|ROW_LIMIT|SCHEMA_MISMATCH|INPUT_FORMULAS|INVALID_PROPERTY|INVALID_HTTPS_LOOKUP_URL|INVALID_DAILY_COUNTER|TIME_BUDGET_EXHAUSTED)\b/.test(message)?
      message.split(':')[0]:'UNEXPECTED_ERROR_CHECK_EDITOR';
    console.error(detail);
    return {status,detail};
  } finally {
    try {
      if(logs) log_(logs,[new Date(started).toISOString(),runId,mode,status,rows,clean,review,
        budget.runs,budget.fetches,Date.now()-started,detail]);
      SpreadsheetApp.flush();
    } catch (_) { console.error('LOG_WRITE_FAILED'); }
    finally { lock.releaseLock(); }
  }
}
function runPipeline() { return execute_(false); }
function runTestPipeline() { setupDemo(); return execute_(true); }

function sampleRows_() {
  return [
    ['L001','  northstar learning  ',' partnership desk ',' PARTNERS@NORTHSTAR.EXAMPLE ','https://www.northstar.example/about','EdTech',65,'high','workshop interest','Synthetic'],
    ['L002','Bright Path College','Training Office','training@brightpath.example','https://www.brightpath.example','college',120,'medium','workshop interest','Synthetic'],
    ['L003','Orbit Tools Pvt Ltd','Operations','ops@orbit.example','https://orbit.example','MSME',22,'high','manual workflows','Synthetic'],
    ['L004','Cloud Fern SaaS','Engineering Desk','eng@cloudfern.example','cloudfern.example','SaaS',45,'high','manual workflows','Synthetic'],
    ['L005','Skill Grove','Workshop Desk','workshops@skillgrove.example','skillgrove.example','training',15,'medium','workshop interest','Synthetic'],
    ['L006','Cedar Network','Partner Desk','partner@cedar.example','cedar.example','other',8,'low','partner referral','Synthetic'],
    ['L007',' NORTHSTAR LEARNING ','Partnership Desk','partners@northstar.example','northstar.example','edtech',65,'high','workshop interest','Synthetic'],
    ['L008','Orbit Tools Limited','Support Desk','support@orbit.example','https://portal.orbit.example','msme',22,'high','manual workflows','Synthetic'],
    ['L009','Harbor Learning','Admin Desk','hello@harbor.example','harbor.example','edtech',30,'medium','partner referral','Synthetic'],
    ['L010','Harbor Learning Pvt Ltd','Support Desk','team@harbor.example','harbor.example','edtech',30,'medium','partner referral','Synthetic'],
    ['L011','Mist Labs','Ops Desk','bad@@mist.example','mist.example','saas',12,'high','manual workflows','Synthetic'],
    ['L012','','Operations','ops@missing.example','missing.example','msme',12,'medium','none','Synthetic'],
    ['L013','Free Mail Demo','Info Desk','example-synthetic@gmail.com','','other',5,'low','none','Synthetic — fictitious address; never contact'],
    ['L014','Acorn Works','Ops Desk','acorn-synthetic@gmail.com','https://acorn.example','msme',12,'medium','manual workflows','Synthetic — fictitious address; never contact'],
    ['L015','Blue Lake','Info Desk','team@bluelake.example','otherlake.example','college',70,'high','workshop interest','Synthetic'],
    ['L016','Maple Sponsor','Sponsor Desk','sponsor@maple.example','maple.example','workshop sponsor',90,'high','workshop interest','Synthetic'],
    ['L017','Pebble Team','Ops Desk','team@pebble.example','pebble.example','msme','unknown','medium','manual workflows','Synthetic'],
    ['L018','Juniper Studio','Ops Desk','ops@juniper.example','juniper.example','saas',9,'low','none','Synthetic']
  ];
}
function masterRows_() { return [['M001','Harbor Learning','Partnership Desk','hello@harbor.example','harbor.example','edtech',30,'medium','partner referral','Synthetic master']]; }

function pitchRows_() {
  return [
    ['EdTech / College','Manual registration and attendance','Technical Workshop','Automate intake and attendance logs','Synthetic demo; no outreach'],
    ['MSME Operations','Duplicate leads or scattered records','Workflow Audit','Map duplicates, handoffs and validation rules','Research template only'],
    ['SaaS Team','Manual onboarding or status updates','Workflow Audit','Prototype quota-aware webhook and retry flow','Research template only'],
    ['Training Provider','Repeated workshop reporting','Technical Workshop','Build reusable reporting and verification templates','Research template only'],
    ['Ecosystem Sponsor','Needs measurable program support','Partner Referral / Workshop Sponsor','Suggest an anonymized workshop impact dashboard','Research template only']
  ];
}
/**
 * Separate internal touchpoints from the PUBLIC certificate schema.
 * Example only: no write to certificates.json, no certificate issuance, no PII.
 */
function verificationFunnelMapping() {
  return {
    privateTouchpoint:{touchpoint_id:'TP-DEMO-001', partner_ref:'PARTNER-DEMO-001',
      stage:'REFERRAL_REVIEW', consent_scope:'internal_research', certificate_link:null},
    publicCertificate:{certificate_id:'CERT-DEMO-001', program_code:'DEMO-PROGRAM',
      issued_on:'2026-12-26', status:'DEMO_NOT_ISSUED'}
  };
}
function setupDemo() {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(5000)) throw new Error('BUSY: try setup later.');
  try {
    const ss=spreadsheet_(), raw=tab_(ss,WF.raw,WF.rawHeader), master=tab_(ss,WF.master,WF.rawHeader);
    [WF.clean,WF.review].forEach(n=>tab_(ss,n,WF.outHeader)); tab_(ss,WF.logs,WF.logHeader);
    // Seed once, never overwrite existing raw/master rows.
    if(raw.getLastRow()===1) writeRows_(raw,2,sampleRows_());
    if(master.getLastRow()===1) writeRows_(master,2,masterRows_());
    const pitch=tab_(ss,WF.pitch,['Audience','Observed Workflow Need','Research Angle','Sample Value Proposition','Boundary']);
    if(pitch.getLastRow()===1) writeRows_(pitch,2,pitchRows_());
    const map=tab_(ss,WF.mapping,['Visibility','Field','Synthetic Example','Boundary']);
    if(map.getLastRow()===1) {
      const demo=verificationFunnelMapping();
      const data=Object.entries(demo.privateTouchpoint).map(([k,v])=>['PRIVATE',k,v===null?'(none)':v,'Internal only; never publish'])
        .concat(Object.entries(demo.publicCertificate).map(([k,v])=>['PUBLIC SCHEMA ONLY',k,v,'Independent certificate authority; not issued by lead pipeline']));
      writeRows_(map,2,data);
    }
    SpreadsheetApp.flush();
    return {status:'READY',url:ss.getUrl()};
  } finally {lock.releaseLock();}
}
/** Runnable built-in assertions: no external API or spreadsheet access. */
function runLogicTests() {
  let passed=0;
  function assert(name,ok){if(!ok) throw new Error('TEST_FAILED: '+name);passed++;}
  const result=classify_(sampleRows_(),masterRows_());
  assert('all 18 routed',result.clean.length+result.review.length===18);
  assert('9 clean',result.clean.length===9);
  assert('9 review',result.review.length===9);
  assert('company casing',result.clean[0][1]==='Northstar Learning');
  assert('email casing',result.clean[0][3]==='partners@northstar.example');
  assert('root co.in',rootDomain_('https://www.foo.co.in/x')==='foo.co.in');
  assert('suffix alone',rootDomain_('co.in')==='');
  assert('free mail no domain',!normalize_(sampleRows_()[12]).domain);
  assert('free mail with website',normalize_(sampleRows_()[13]).domain==='acorn.example');
  assert('domain conflict',result.review.find(r=>r[0]==='L015')[14].includes('EMAIL_WEBSITE_DOMAIN_CONFLICT'));
  assert('batch email',result.review.find(r=>r[0]==='L007')[14].includes('BATCH_DUPLICATE_EMAIL'));
  assert('batch domain company',result.review.find(r=>r[0]==='L008')[14].includes('BATCH_DUPLICATE_DOMAIN_COMPANY'));
  assert('master email',result.review.find(r=>r[0]==='L009')[14].includes('MASTER_DUPLICATE_EMAIL'));
  assert('master domain company',result.review.find(r=>r[0]==='L010')[14].includes('MASTER_DUPLICATE_DOMAIN_COMPANY'));
  assert('score 100',result.clean[0][11]===100);
  assert('workshop tier',result.clean[0][12]==='Workshop_Sponsor');
  assert('workflow tier',result.clean.find(r=>r[0]==='L003')[12]==='Workflow_Audit');
  assert('formula escaping',safeCell_('=1+1')==="'=1+1");
  assert('determinism',JSON.stringify(result)===JSON.stringify(classify_(sampleRows_(),masterRows_())));
  assert('PII-free public mapping',!Object.keys(verificationFunnelMapping().publicCertificate).some(k=>/email|name|lead|partner|contact|touchpoint/i.test(k)));
  console.log('PASS: '+passed+' logic checks');
  return {passed};
}
function formatAllSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheets = ss.getSheets();

  sheets.forEach(sheet => {
    const rows = sheet.getLastRow();
    const cols = sheet.getLastColumn();

    if (rows === 0 || cols === 0) return;

    // Automatically resize all used columns
    sheet.autoResizeColumns(1, cols);

    // Maintain readable minimum and maximum widths
    for (let col = 1; col <= cols; col++) {
      const width = sheet.getColumnWidth(col);
      sheet.setColumnWidth(col, Math.min(Math.max(width + 20, 120), 400));
    }

    // Wrap long text
    sheet.getRange(1, 1, rows, cols).setWrap(true);

    // Adjust row heights
    sheet.autoResizeRows(1, rows);

    // Keep the header visible while scrolling
    sheet.setFrozenRows(1);
  });

  ss.toast("All sheets formatted successfully!", "Completed", 5);
}

function createDashboard() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // Create or refresh the Dashboard tab
  let sheet = ss.getSheetByName("Dashboard");

  if (!sheet) {
    sheet = ss.insertSheet("Dashboard", 0);
  }

  sheet.getCharts().forEach(chart => sheet.removeChart(chart));
  sheet.getRange("A1:H36").breakApart().clear();

  // Dashboard layout
  sheet.setHiddenGridlines(true);
  sheet.setColumnWidths(1, 8, 115);
  sheet.setColumnWidth(1, 190);
  sheet.setRowHeights(1, 36, 27);

  sheet.getRange("A1:H36")
    .setFontFamily("Arial")
    .setBackground("#F1F5F9");

  // Dashboard heading
  sheet.getRange("A1:H2").merge()
    .setValue("3SVK | B2B WORKFLOW DASHBOARD")
    .setBackground("#17365D")
    .setFontColor("#FFFFFF")
    .setFontSize(20)
    .setFontWeight("bold")
    .setVerticalAlignment("middle")
    .setHorizontalAlignment("center");

  sheet.getRange("A3:H3").merge()
    .setValue("Week 1 - Lead Enrichment & Verification Funnel")
    .setHorizontalAlignment("center")
    .setFontColor("#475569");

  // KPI cards
  const cards = [
    {
      label: "TOTAL LEADS",
      header: "A5:B5",
      value: "A6:B7",
      formula: "=COUNTA(Raw_Sample_Leads!A2:A)",
      color: "#2563EB"
    },
    {
      label: "CLEAN LEADS",
      header: "C5:D5",
      value: "C6:D7",
      formula: "=COUNTA(Clean_Leads!A2:A)",
      color: "#16A34A"
    },
    {
      label: "REVIEW NEEDED",
      header: "E5:F5",
      value: "E6:F7",
      formula: "=COUNTA(Review_Needed!A2:A)",
      color: "#D97706"
    },
    {
      label: "CLEAN LEAD RATE",
      header: "G5:H5",
      value: "G6:H7",
      formula: "=IFERROR(C6/(C6+E6),0)",
      color: "#0891B2"
    }
  ];

  cards.forEach(card => {
    sheet.getRange(card.header).merge()
      .setValue(card.label)
      .setBackground(card.color)
      .setFontColor("white")
      .setFontWeight("bold")
      .setHorizontalAlignment("center");

    sheet.getRange(card.value).merge()
      .setFormula(card.formula)
      .setBackground("white")
      .setFontColor(card.color)
      .setFontSize(28)
      .setFontWeight("bold")
      .setHorizontalAlignment("center")
      .setVerticalAlignment("middle");
  });

  sheet.getRange("G6").setNumberFormat("0.0%");

  // Lead distribution table
  sheet.getRange("A10:B12").setValues([
    ["Lead Status", "Count"],
    ["Clean Leads", "=COUNTA(Clean_Leads!A2:A)"],
    ["Review Needed", "=COUNTA(Review_Needed!A2:A)"]
  ]);

  // Partnership categories table
  sheet.getRange("A16:B19").setValues([
    ["Lead Category", "Count"],
    ["Workshop Sponsor",
      '=COUNTIF(Clean_Leads!M2:M,"Workshop_Sponsor")'],
    ["Workflow Audit",
      '=COUNTIF(Clean_Leads!M2:M,"Workflow_Audit")'],
    ["Partner Referral",
      '=COUNTIF(Clean_Leads!M2:M,"Partner_Referral")']
  ]);

  // Latest execution details
  sheet.getRange("A23:B29").setValues([
    ["Execution Metrics", "Value"],
    ["Total Run Entries", "=COUNTA(Run_Logs!A2:A)"],
    ["Successful Runs", '=COUNTIF(Run_Logs!D2:D,"SUCCESS")'],
    ["Average Clean Score", "=IFERROR(ROUND(AVERAGE(Clean_Leads!L2:L),1),0)"],
    ["Latest Status",
      '=IF(COUNTA(Run_Logs!A2:A)=0,"NOT RUN",INDEX(Run_Logs!D:D,COUNTA(Run_Logs!A:A)))'],
    ["Latest Duration (Sec)",
      '=IF(COUNTA(Run_Logs!A2:A)=0,0,INDEX(Run_Logs!J:J,COUNTA(Run_Logs!A:A))/1000)'],
    ["Latest Mode",
      '=IF(COUNTA(Run_Logs!A2:A)=0,"NOT RUN",INDEX(Run_Logs!C:C,COUNTA(Run_Logs!A:A)))']
  ]);

  // Style summary tables
  ["A10:B10", "A16:B16", "A23:B23"].forEach(range => {
    sheet.getRange(range)
      .setBackground("#17365D")
      .setFontColor("white")
      .setFontWeight("bold");
  });

  ["A11:B12", "A17:B19", "A24:B29"].forEach(range => {
    sheet.getRange(range)
      .setBackground("#FFFFFF")
      .setBorder(true, true, true, true, true, true);
  });

  sheet.getRange("A10:B29").setWrap(true);
  sheet.getRange("B28").setNumberFormat("0.000");

  // Lead distribution doughnut chart
  const pieChart = sheet.newChart()
    .setChartType(Charts.ChartType.PIE)
    .addRange(sheet.getRange("A10:B12"))
    .setNumHeaders(1)
    .setPosition(10, 4, 0, 0)
    .setOption("title", "Lead Distribution")
    .setOption("pieHole", 0.55)
    .setOption("colors", ["#16A34A", "#D97706"])
    .setOption("width", 550)
    .setOption("height", 300)
    .build();

  sheet.insertChart(pieChart);

  // Partnership category bar chart
  const barChart = sheet.newChart()
    .setChartType(Charts.ChartType.BAR)
    .addRange(sheet.getRange("A16:B19"))
    .setNumHeaders(1)
    .setPosition(23, 4, 0, 0)
    .setOption("title", "Business Partnership Categories")
    .setOption("colors", ["#2563EB"])
    .setOption("legend", {position: "none"})
    .setOption("width", 550)
    .setOption("height", 300)
    .build();

  sheet.insertChart(barChart);

  sheet.setFrozenRows(3);
  sheet.activate();

  SpreadsheetApp.flush();

  ss.toast("Automated dashboard created!", "Success", 5);
}

function createHowToRun() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let sheet = ss.getSheetByName("How_To_Run");

  if (!sheet) {
    sheet = ss.insertSheet("How_To_Run");
  }

  sheet.getRange("A1:B30").breakApart().clear();
  sheet.setHiddenGridlines(true);

  // Project documentation
  const data = [
    ["Section", "Description"],

    ["Project", "B2B Lead Enrichment & Automated Verification Funnel"],

    ["Task ID", "TSK-DCF9295F"],

    ["Developer", "Ganduri Manikanta"],

    ["Technology", "Google Sheets, Google Apps Script and JavaScript"],

    ["Objective", "Automate business lead cleaning, deduplication, scoring and verification routing."],

    ["Step 1", "Open this spreadsheet. If you have viewer access, select File > Make a copy."],

    ["Step 2", "Open Extensions > Apps Script and ensure the workflow code is available."],

    ["Step 3", "Select runTestPipeline from the function dropdown and click Run. Review and authorize the permissions if requested."],

    ["Step 4", "Check Clean_Leads, Review_Needed, Run_Logs and Dashboard."],

    ["Expected Output", "18 synthetic records: 9 clean leads and 9 review records, using the original sample dataset."],

    ["Data Cleaning", "Removes extra spaces, standardizes company names, validates email syntax and extracts business domains."],

    ["Deduplication", "Checks lead IDs, normalized emails and domain + company keys against master and incoming records."],

    ["Scoring Logic", "Organization type: 30, Team size: 25, Automation readiness: 30, Workflow signal: 15."],

    ["Lead Categories", "Workshop_Sponsor, Workflow_Audit and Partner_Referral."],

    ["Quota Strategy", "Local limits of 20 runs and 50 external request attempts per UTC day."],

    ["Error Handling", "Try/catch, exponential backoff, LockService and persisted quota counters."],

    ["Verification", "Offline mode validates data locally. External domain verification requires an approved API configuration."],

    ["Privacy", "Uses synthetic data and keeps private partner touchpoints separate from public certificate schemas."],

    ["Dashboard", "Automatically updates counts, scores, charts and execution information from the workflow tabs."],

    ["Testing", "Run runLogicTests to check 20 internal assertions. Run the pipeline twice to confirm output records do not duplicate."],

    ["Limitations", "Email syntax checks do not prove mailbox ownership. Domain extraction uses a limited suffix list. No real certificates are issued."]
  ];

  // Title
  sheet.getRange("A1:B2").merge()
    .setValue("3SVK | PROJECT DOCUMENTATION")
    .setBackground("#17365D")
    .setFontColor("#FFFFFF")
    .setFontSize(20)
    .setFontWeight("bold")
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle");

  // Insert documentation
  sheet.getRange(3, 1, data.length, 2)
    .setValues(data)
    .setFontFamily("Arial")
    .setFontSize(11)
    .setWrap(true)
    .setVerticalAlignment("middle");

  // Table header
  sheet.getRange("A3:B3")
    .setBackground("#17365D")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold");

  // Section labels
  sheet.getRange(4, 1, data.length - 1, 1)
    .setBackground("#E8EFF7")
    .setFontWeight("bold")
    .setFontColor("#17365D");

  // Set column widths
  sheet.setColumnWidth(1, 220);
  sheet.setColumnWidth(2, 700);

  // Adjust row heights and borders
  sheet.autoResizeRows(3, data.length);

  sheet.getRange(3, 1, data.length, 2)
    .setBorder(true, true, true, true, true, true,
      "#CBD5E1", SpreadsheetApp.BorderStyle.SOLID);

  sheet.setFrozenRows(3);
  sheet.activate();

  ss.toast("Project documentation created!", "Success", 5);
}

