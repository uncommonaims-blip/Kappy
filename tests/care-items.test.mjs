import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const calendar=readFileSync(new URL('../calendar-days.js',import.meta.url),'utf8');
const url='data:text/javascript,'+encodeURIComponent(calendar);
const source=readFileSync(new URL('../care-items.js',import.meta.url),'utf8').replace(/'\.\/calendar-days\.js[^']*'/,JSON.stringify(url));
const {itemFor,weekStart,weekDays,summarize,describeDetails,dayDetail}=await import('data:text/javascript,'+encodeURIComponent(source));
const start=new Date(2026,11,21),after=new Date(2026,11,29,10);
const events=(key,list)=>list.flatMap((v,i)=>v===null?[]:[{activity_key:key,occurred_at:new Date(2026,11,21+i,12).toISOString(),amount:v==='?'?null:v}]);
const water=(list,range={low:6,high:8},now=after)=>summarize(itemFor('water'),events('water',list),range,start,now);
test('weeks run Monday to Sunday, also when the clocks change',()=>{
 assert.equal(weekStart(new Date(2026,11,27,23)).getDate(),21);assert.equal(weekStart(new Date(2026,11,28)).getDate(),28);assert.equal(weekStart(after,-1).getDate(),21);
 assert.deepEqual(weekDays(new Date(2027,2,8)).map(d=>d.getDate()),[8,9,10,11,12,13,14]);
});
test('nothing is judged without a range',()=>{const w=water([1,1,1,1,1,1,1],null);assert.equal(w.level,null);assert.ok(w.days.every(d=>d.state==='seen'))});
test('the three symbols',()=>{
 assert.equal(water([6,7,6,5,7,6,8]).level,'good');assert.equal(water([6,7,5,null,6,4,7]).level,'watch');assert.equal(water([2,1,9,13,6,2,2]).level,'bad');
});
test('a day nobody recorded is not a failure, but too few records is never a green check',()=>{
 const w=water([6,null,null,null,null,null,7]);assert.equal(w.days[1].state,'none');assert.equal(w.level,'watch');assert.match(w.reason,/5 days unclear/);
});
test('a missing amount is not read as too low',()=>{const d=water([2,'?',6,6,6,6,6]).days;assert.equal(d[0].state,'below');assert.equal(d[1].state,'seen');assert.match(dayDetail(itemFor('water'),d[1]),/amount not added/)});
test('today is not too low until it is over, and later days are blank',()=>{
 const w=water([6,2],undefined,new Date(2026,11,22,9));assert.equal(w.days[1].state,'seen');assert.equal(w.days[2].state,'ahead');assert.equal(w.level,'good');
});
test('far outside the range is marked more strongly',()=>{const d=water([2,5,9,13]).days;assert.deepEqual(d.slice(0,4).map(x=>x.far),[true,false,false,true])});
test('details read plainly',()=>{
 assert.equal(describeDetails({activity_key:'water',amount:1,details:'With lunch'}),'1 cup · With lunch');
 assert.equal(describeDetails({activity_key:'medication',amount:null,details:'A, 1 mg\nB, 2 mg'}),'A, 1 mg, B, 2 mg');
 assert.equal(describeDetails({activity_key:'custom_x',amount:null,details:null}),'');
});
