const test = require('node:test');
const assert = require('node:assert/strict');
const backup = require('../dist/services/backup.js');
const key = 'goal-days/v1';
const rows = n => JSON.stringify(Array.from({length:n}, (_,i)=>({id:String(i),name:'目标'+i,date:'2027-01-01'})));
function fixture(t, n=1) {
  const saved = global.wx;
  t.after(()=>{ if (saved === undefined) delete global.wx; else global.wx=saved; });
  const store = new Map([[key, rows(n)]]);
  global.wx = {
    getStorageSync:k=>store.get(k)??'',
    setStorageSync:(k,v)=>store.set(k,v),
    removeStorageSync:k=>store.delete(k),
  };
  return store;
}
function incoming(data = {[key]:JSON.stringify([{id:'new',name:'新目标',date:'2027-01-01'}])}) {
  return {schemaVersion:1,exportedAt:'2026-12-18',data,checksum:backup.computeBackupChecksum(data)};
}
test('备份：读失败不能导出带有效校验码的空备份', t=>{
  fixture(t);
  wx.getStorageSync=()=>{throw Error('busy')};
  assert.throws(()=>backup.exportLocalBackup(),/读取/);
});
test('备份：合并只用同一份快照，避免二次读取失败清空旧数据', t=>{
  const store=fixture(t,3); let reads=0;
  const read=wx.getStorageSync;
  wx.getStorageSync=k=>{if(k===key && ++reads===2) throw Error('busy');return read(k)};
  const result=backup.applyLocalBackup(incoming(),'merge');
  assert.equal(JSON.parse(store.get(key)).length,result.ok?4:3);
});
test('备份：合并超限不得静默截断或写入，覆盖超限同样拒绝',t=>{
  const store=fixture(t,50);
  for(const mode of ['merge','overwrite']){
    const result=backup.applyLocalBackup(mode==='merge'?incoming():incoming({[key]:rows(51)}),mode);
    assert.equal(result.ok,false);
    assert.match(result.error,/51.*50/);
    assert.equal(store.get(key),rows(50));
  }
});
test('备份：持续写入失败不得误报已回滚，可重试还原',t=>{
  const store=fixture(t); const write=wx.setStorageSync; let writes=0;
  wx.setStorageSync=(k,v)=>{if(++writes>=2)throw Error('busy');write(k,v)};
  const result=backup.applyLocalBackup(incoming({[key]:rows(2),'campus-pref/v1':'guangzhou'}),'overwrite');
  assert.equal(result.ok,false);
  assert.match(result.error,/未能完整还原/);
  wx.setStorageSync=write;
  assert.equal(result.retryRollback(),true);
  assert.equal(store.get(key),rows(1));
});
test('备份：本机内容损坏时拒绝合并，避免原值消失',t=>{
  const store=fixture(t);store.set(key,'broken');
  assert.equal(backup.applyLocalBackup(incoming(),'merge').ok,false);
  assert.equal(store.get(key),'broken');
});
test('备份：校验预览不写入，预览后本机变化必须重新确认',t=>{
  const store=fixture(t);
  const result=backup.applyLocalBackup(incoming(),'merge',{previewOnly:true});
  assert.equal(store.get(key),rows(1));
  assert.equal(result.preview.goals,2);
  store.set(key,rows(3));
  assert.equal(backup.applyLocalBackup(incoming(),'merge',{expectedFingerprint:result.fingerprint}).ok,false);
  assert.equal(store.get(key),rows(3));
});
test('备份：各类记录与单课待办分别检查上限，不能部分覆盖',t=>{
  const store=fixture(t);
  for (const [field,max] of [['exam-cards/v1',50],['study-focus/v1',120],['defense-history/v1',20]]) {
    const result=backup.applyLocalBackup(incoming({[field]:rows(max+1)}),'overwrite');
    assert.equal(result.ok,false);
    assert.equal(store.get(key),rows(1));
  }
  const todos=Array.from({length:31},(_,i)=>({id:String(i),title:'作业'+i}));
  const notes=JSON.stringify({math:{todos,absenceCount:1}});
  assert.equal(backup.applyLocalBackup(incoming({ln_timetable_course_notes_v1:notes}),'merge').ok,false);
  assert.equal(store.size,1);
});
test('备份：预览保留同编号的更新记录，明确冲突数量',t=>{
  const store=fixture(t);
  const result=backup.applyLocalBackup(incoming({[key]:rows(2)}),'merge',{previewOnly:true});
  assert.equal(result.conflicts,1);
  assert.equal(result.preview.goals,2);
  assert.equal(store.get(key),rows(1));
});
