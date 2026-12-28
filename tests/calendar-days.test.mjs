import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ='America/New_York';
const {onDay,shiftTimes,describeEntry,loadMonth,monthRange}=await import('../calendar-days.js');
const at=(starts_at,ends_at,more={})=>({kind:'shift',status:'approved',starts_at,ends_at,...more});
test('an overnight shift shows on the evening it starts and the morning it ends',()=>{
 const night=at('2026-12-30T01:00:00Z','2026-12-30T13:00:00Z');
 assert.deepEqual(['2026-12-28','2026-12-29','2026-12-30','2026-12-31'].filter(d=>onDay(night,d)),['2026-12-29','2026-12-30']);
 assert.match(shiftTimes(night),/^Tue 8:00\sPM – Wed 8:00\sAM$/);
});
test('a one-day entry and a shift ending at midnight stay on one day',()=>{
 for(const e of [at('2026-12-29T05:00:00Z','2026-12-30T04:59:59Z'),at('2026-12-29T17:00:00Z','2026-12-30T05:00:00Z')])
  assert.deepEqual(['2026-12-28','2026-12-29','2026-12-30'].filter(d=>onDay(e,d)),['2026-12-29']);
});
test('days with a clock change keep their own shifts',()=>{
 assert.ok(onDay(at('2027-03-15T03:30:00Z','2027-03-15T03:59:00Z'),'2027-03-14'));
 assert.ok(!onDay(at('2027-03-15T04:00:00Z','2027-03-15T05:00:00Z'),'2027-03-14'));
});
test('a shift names its caregiver, or says that nobody is assigned',()=>{
 const e=at('2026-12-29T13:00:00Z','2026-12-30T01:00:00Z');
 assert.match(describeEntry({...e,assigned_to:'a'},()=>'Morgan'),/^Morgan · 8:00\sAM – 8:00\sPM$/);
 assert.match(describeEntry(e,()=>'Morgan'),/^No caregiver assigned/);
});
test('a busy month is read page by page and errors are not hidden',async()=>{
 const rows=Array.from({length:12},(_,id)=>({id}));
 const client=result=>({from:()=>{const q={};for(const m of ['select','eq','lt','gt','order'])q[m]=()=>q;q.range=async(a,b)=>result(a,b);return q}});
 assert.equal((await loadMonth(client((a,b)=>({data:rows.slice(a,b+1)})),'t','2026-12',5)).length,12);
 await assert.rejects(loadMonth(client(()=>({error:Error('offline')})),'t','2026-12'),/offline/);
 assert.deepEqual(monthRange('2026-12'),{from:'2026-12-01T05:00:00.000Z',to:'2027-01-01T05:00:00.000Z'});
});
