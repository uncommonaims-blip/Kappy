import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
// Only the date functions are loaded, because the rest of the file needs a browser.
const source=readFileSync(new URL('../calendar-billing.js',import.meta.url),'utf8');
const {billingPeriod,billingWeek}=await import('data:text/javascript,'+encodeURIComponent(source.slice(source.indexOf('export function billingPeriod'),source.indexOf('export async function mountCalendarBilling'))));
const hours=w=>(Date.parse(w.end)-Date.parse(w.start))/3600000;
test('a billing week is Monday through Sunday, ending at midnight Eastern',()=>{
 assert.deepEqual(billingWeek('2026-12-27'),{start:'2026-12-21T05:00:00.000Z',end:'2026-12-28T05:00:00.000Z'});
 assert.deepEqual(billingWeek('2026-07-05'),{start:'2026-06-29T04:00:00.000Z',end:'2026-07-06T04:00:00.000Z'});
});
test('weeks with a clock change have no gap or overlap',()=>{
 assert.equal(hours(billingWeek('2027-03-14')),167);assert.equal(hours(billingWeek('2026-11-01')),169);
 for(const [a,b] of [['2027-03-07','2027-03-14'],['2027-03-14','2027-03-21'],['2026-10-25','2026-11-01'],['2026-11-01','2026-11-08']])assert.equal(billingWeek(a).end,billingWeek(b).start);
});
test('the screen opens on the last finished week',()=>{
 assert.equal(billingPeriod(new Date('2026-12-28T04:59:00Z')),'2026-12-20','Sunday 11:59 PM');
 assert.equal(billingPeriod(new Date('2026-12-28T05:00:00Z')),'2026-12-27','Monday midnight');
});
