import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ='America/New_York';
const {requestDays,coverOptions}=await import('../schedule-requests.js');
test('a request covers whole local days, however it was entered',()=>{
 const days={first:'2027-01-12',last:'2027-01-13',from:'2027-01-12T05:00:00.000Z',to:'2027-01-14T05:00:00.000Z'};
 assert.deepEqual(requestDays({starts_at:'2027-01-12T05:00:00Z',ends_at:'2027-01-14T04:59:59Z'}),days,'from the calendar');
 assert.deepEqual(requestDays({starts_at:'2027-01-12T12:00:00Z',ends_at:'2027-01-13T13:00:00Z'}),days,'from the request form');
});
test('people are listed best fit first, with the reason',()=>{
 const shift={starts_at:'2027-01-12T13:00:00Z',ends_at:'2027-01-13T01:00:00Z'};
 const at=(kind,who,more={})=>({kind,created_by:who,starts_at:'2027-01-12T05:00:00Z',ends_at:'2027-01-13T04:59:59Z',...more});
 const people=[['ben','Ben'],['ann','Ann'],['cal','Cal'],['dee','Dee'],['eve','Eve'],['fay','Fay','family']].map(([user_id,display_name,role='caregiver'])=>({user_id,display_name,role}));
 const entries=[at('shift','ann',{assigned_to:'ann'}),at('unavailable','cal'),at('available','eve'),
  at('shift','ann',{assigned_to:'dee',starts_at:'2027-01-13T01:00:00Z',ends_at:'2027-01-13T13:00:00Z'})];
 assert.deepEqual(coverOptions(shift,entries,people,'ben').map(o=>o.name+' '+o.state),['Eve available','Dee free','Cal unavailable','Ann working']);
 const offers=[['cal','yes'],['dee','waiting'],['eve','no'],['ann','yes']].map(([user_id,answer])=>({shift_id:'s',user_id,answer}));
 assert.deepEqual(coverOptions({id:'s',...shift},entries,people,'ben',offers).map(o=>o.name+' · '+o.note),['Cal · said yes','Dee · nothing else scheduled, asked','Eve · said no','Ann · already working'],'an answer counts for more than the calendar, but not more than another shift');
 const over=[['cal','rest'],['dee','hours']].map(([user_id,reason])=>({shift_id:'s',user_id,reason}));
 assert.deepEqual(coverOptions({id:'s',...shift},entries,people,'ben',offers,[],over).slice(0,2).map(o=>o.name+' · '+o.note),['Cal · said yes, but not enough rest','Dee · over their weekly hours, asked'],'a limit is shown next to the answer');
 assert.deepEqual(coverOptions({id:'other',...shift},entries,people,'ben',offers).map(o=>o.asked),[false,false,false,false],'answers belong to one shift');
});
