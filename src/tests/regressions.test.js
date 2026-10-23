const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Core = require('../core');
const Analysis = require('../analysis');
const Integrity = require('../data-integrity');
const day = date => ({date,slots:Array(48).fill(null),secondarySlots:Array(48).fill(null),notes:Array(48).fill(null),planned:Array(48).fill(false),mood:null,energy:null});
const fixture = () => Core.normalize({schemaVersion:7,year:2026,categories:[{code:'a',name:'Study',group:'Productive'},{code:'b',name:'Music',group:'Leisure'}],days:['2026-10-11','2026-10-12','2026-10-13'].map(day)});

test('malformed backups are rejected without crashing validation', () => {
  for(const days of [{},true,12,'broken',[null],[5]]) assert.equal(Integrity.validatePayload({categories:[],days}).valid,false);
  assert.equal(Integrity.validatePayload({categories:[],days:[]}).valid,true);
});
test('invalid dates, duplicate dates, unknown future schema, and invalid concurrency fail validation',()=>{
  for(const change of [s=>s.days[0].date='2026-02-30',s=>s.days.push(s.days[0]),s=>s.schemaVersion=999,s=>s.days[0].secondarySlots[0]='b']){
    const s=fixture(); change(s); assert.equal(Integrity.validatePayload(s).valid,false);
  }
});
test('empty activity codes never turn into tracked time',()=>{
  const s=fixture();s.days[0].slots[0]='';s.days[0].slots[1]='   ';
  const normalized=Core.normalize(s);
  assert.equal(normalized.days[0].slots[0],null);
  assert.equal(normalized.days[0].slots[1],null);
  assert.equal(Core.hours(normalized.days),0);
  assert.equal(Core.completion(normalized.days[0]).slots,0);
});
test('future dates in a custom range do not dilute coverage or goals',()=>{
  const s=fixture();s.days[0].slots[0]='a';s.days[1].slots[0]='a';s.days[2].slots[0]='a';
  const now=new Date('2026-10-11T12:00:00');
  const report=Analysis.dashboard(Core,s.days,s.categories,s.goals,'#123456',now);
  assert.deepEqual(report.days.map(d=>d.date),['2026-10-11']);
  assert.equal(report.hours,.5);
  assert.equal(report.coverage,.5/24*100);
  assert.equal(report.goalProgress[0].targetHours,15/7);
  assert.deepEqual(Analysis.insights(Core,s.days,s.categories,now).days.map(d=>d.date),['2026-10-11']);
});
test('invalid upcoming events are rejected before a backup can be restored',()=>{
  for(const change of [
    event=>event.date='2026-02-30',
    event=>event.time='25:99',
    event=>event.title=' ',
    event=>event.kind='other',
  ]){
    const s=fixture();s.events=[{id:'one',date:'2026-10-20',title:'Exam',kind:'exam',time:'13:30',note:'',pinned:false}];
    change(s.events[0]);assert.equal(Integrity.validatePayload(s).valid,false);
  }
  const s=fixture();s.events=[{id:'one',date:'2026-10-20',title:'Exam'},{id:'one',date:'2026-10-21',title:'Trip'}];
  assert.equal(Integrity.validatePayload(s).valid,false);
});
test('chronological import order is restored without losing notes or assignments',()=>{
  const s=fixture();s.days[0].slots[0]='a';s.days[0].notes[0]='keep this';s.days.reverse();
  const normalized=Core.normalize(s);assert.deepEqual(normalized.days.map(d=>d.date),['2026-10-11','2026-10-12','2026-10-13']);assert.equal(normalized.days[0].notes[0],'keep this');
});
test('This Week respects Sunday and Monday preferences across year boundaries',()=>{
  const s=fixture();
  s.preferences.weekStartsOn='sunday'; assert.equal(Core.periodDays(s,'This Week','2026-10-13')[0].date,'2026-10-11');
  s.preferences.weekStartsOn='monday'; assert.equal(Core.periodDays(s,'This Week','2026-10-13')[0].date,'2026-10-12');
  s.days=['2025-12-28','2025-12-29','2026-01-01'].map(day);s.preferences.weekStartsOn='sunday';assert.equal(Core.periodDays(s,'This Week','2026-01-01')[0].date,'2025-12-28');
});
test('planned future time stays out of reports while concurrent time remains wall-clock time',()=>{
  const s=fixture(),d=s.days[0];d.slots[0]='a';d.secondarySlots[0]='b';d.slots[47]='a';d.planned[47]=true;
  const now=new Date('2026-10-11T12:00:00');
  const report=Analysis.dashboard(Core,s.days,s.categories,s.goals,'#123456',now);
  assert.equal(report.hours,.5);assert.equal(report.concurrentHours,.5);assert.equal(report.participation.total.a,1);assert.equal(report.participation.total.b,1);
  assert.equal(Core.realizedHours(s.days,now),Core.hours(Core.realizedDays(s.days,now)));
});
test('All Time excludes dates containing only future plans',()=>{
  const s=fixture();s.days[0].slots[0]='a';const future=day('2099-12-31');future.slots[0]='a';future.planned[0]=true;s.days.push(future);
  assert.deepEqual(Core.periodDays(s,'All Time').map(d=>d.date),['2026-10-11']);
});
test('copy/paste preserves note, plan, and simultaneous activity, and clips at midnight',()=>{
  const s=fixture();Object.assign(s.days[0],{slots:Array(48).fill('a'),secondarySlots:Array(48).fill('b'),notes:Array(48).fill('note'),planned:Array(48).fill(true)});
  const clip=Core.copyRectangle(s.days,{anchor:{row:0,slot:0},current:{row:0,slot:1}});Core.pasteRectangle(s.days,{row:1,slot:47},clip);
  assert.equal(s.days[1].slots.length,48);assert.equal(s.days[1].secondarySlots[47],'b');assert.equal(s.days[1].notes[47],'note');assert.equal(s.days[1].planned[47],true);assert.equal(s.days[2].slots[0],null);
});
test('complete streak cannot bridge a missing calendar date',()=>{
  const ds=['2026-10-10','2026-10-12','2026-10-13'].map(day);ds.forEach(d=>d.slots.fill('a'));assert.equal(Core.longestCompleteStreak(ds),2);
});
function temporaryRepository(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chrono-audit-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return {dir,repo:Integrity.createRepository({filePath:path.join(dir,'tracker.json'),backupsPath:path.join(dir,'backups'),appVersion:'1.2.1'})};}
test('save, protected checkpoint, restore, and export preserve full data',t=>{
  const {dir,repo}=temporaryRepository(t);const s=fixture();s.days[0].slots[0]='a';repo.save(s);const snap=repo.createSnapshot({protected:true});s.days[0].notes[0]='new note';repo.save(s,{protectedSnapshot:true});
  assert.equal(repo.load().days[0].notes[0],'new note');const restored=repo.restore(snap.revisionId);assert.equal(restored.payload.days[0].notes[0],null);assert.ok(repo.listRevisions().some(r=>r.protected&&r.summary.noteCount===1));
  repo.exportRevision(snap.revisionId,path.join(dir,'export.json'));assert.equal(Integrity.parseFile(path.join(dir,'export.json')).payload.days[0].slots[0],'a');
});
test('invalid save cannot change the previous saved tracker',t=>{
  const {repo}=temporaryRepository(t);repo.save(fixture());const hash=Integrity.contentHash(repo.load());assert.throws(()=>repo.save({categories:[],days:{}}),/invalid tracker/);assert.equal(Integrity.contentHash(repo.load()),hash);
});
test('corrupt recovery contents cannot be restored',t=>{
  const {repo}=temporaryRepository(t);repo.save(fixture());const snap=repo.createSnapshot({protected:true});const corrupt=JSON.parse(fs.readFileSync(snap.path));corrupt.days[0].notes[0]='tampered';fs.writeFileSync(snap.path,JSON.stringify(corrupt));assert.throws(()=>repo.restore(snap.revisionId),/checksum/);
});
test('damaged recovery metadata cannot crash listing or retention',t=>{
  const {repo}=temporaryRepository(t);repo.save(fixture());const snap=repo.createSnapshot();const manifest=JSON.parse(fs.readFileSync(snap.path+'.manifest.json'));manifest.timestamp={bad:true};fs.writeFileSync(snap.path+'.manifest.json',JSON.stringify(manifest));assert.equal(repo.listRevisions().length,1);assert.doesNotThrow(()=>repo.pruneRevisions());
});
test('disk replacement failure keeps the previous saved tracker available',t=>{
  const {repo}=temporaryRepository(t);repo.save(fixture());const s=repo.load();s.days[0].notes[0]='should not commit';const rename=fs.renameSync;let blocked=false;
  fs.renameSync=(from,to)=>{if(!blocked&&to===repo.filePath){blocked=true;throw Error('Synthetic disk failure');}return rename(from,to);};
  try{assert.throws(()=>repo.save(s),/Synthetic disk failure/);}finally{fs.renameSync=rename;}
  assert.equal(repo.load().days[0].notes[0],null);
});
