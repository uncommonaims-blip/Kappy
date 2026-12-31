-- Checks migrations/20270101090000_food_month_reports.sql in team "care": ann is Care Steward, ben and cara caregivers, zoe is outside.
\set QUIET on
delete from public.kappy_activity_events where team_id=t.id('care');delete from storage.objects where bucket_id='kappy-meal-photos';delete from kappy_private.care_entry_history;
insert into t.ids(k) values('m1'),('m2'),('m3') on conflict do nothing;
create table t.base as select date_trunc('month',now() at time zone 'America/New_York')::date-interval '2 months' as start;
create function t.day(n int,hour int default 12) returns timestamptz language sql stable security definer as $$ select (start+make_interval(days=>n-1,hours=>hour)) at time zone 'America/New_York' from t.base $$;
create function t.month() returns date language sql stable security definer as $$ select start::date from t.base $$;
insert into public.kappy_activity_events(id,team_id,author_id,activity_key,activity_label,occurred_at,created_at,amount,details,photo_before) values
 (t.id('m1'),t.id('care'),t.id('ben'),'meal','Ate a meal',t.day(1,0),t.day(1),null,'Half · Chicken soup',t.path('ben','p1')),
 (t.id('m2'),t.id('care'),t.id('ben'),'meal','Ate a meal',t.day(2),t.day(2),null,'All',null),
 (t.id('m3'),t.id('care'),t.id('ben'),'meal','Ate a meal',t.day(2,18),t.day(2),null,'Toast only',null),
 (gen_random_uuid(),t.id('care'),t.id('ben'),'meal','Ate a meal',t.day(3),t.day(3),null,null,null),
 (gen_random_uuid(),t.id('care'),t.id('ben'),'water','Had water',t.day(2),t.day(2),1.5,null,null),
 (gen_random_uuid(),t.id('care'),t.id('ben'),'water','Had water',t.day(2),t.day(2),null,null,null),
 (gen_random_uuid(),t.id('care'),t.id('ben'),'nap','Had a nap',t.day(2),t.day(2),30,null,null),
 (gen_random_uuid(),t.id('care'),t.id('ben'),'meal','Ate a meal',t.day(1,0)-interval '1 minute',t.day(1),null,'All',null);
insert into storage.objects(bucket_id,name,created_at) values('kappy-meal-photos',t.path('ben','p1'),t.day(1)),('kappy-meal-photos',t.path('ben','p2'),t.day(1)),('kappy-meal-photos',t.path('ben','p3'),now());
create function t.food(who text,expr text) returns text language plpgsql as $$ declare r jsonb; x text; begin
 perform set_config('request.jwt.claims',json_build_object('sub',t.id(who))::text,true);
 begin r:=public.kappy_food_month(t.id('care'),t.month()); exception when others then return sqlerrm; end;
 execute 'select ('||expr||')::text from (select $1 r) x' into x using r; return coalesce(x,'none'); end $$;
create function t.due() returns text language sql as $$ select coalesce(string_agg(case p when t.path('ben','p1') then 'p1' when t.path('ben','p2') then 'p2' else 'p3' end,' ' order by p=t.path('ben','p2')),'none') from kappy_private.photos_to_clear() p $$;

select t.is('meals are counted in Eastern days',t.food('cara',$$r->>'meals'$$),'4');
select t.is('by how much was eaten',t.food('cara',$$r->'eaten'$$),'{"All": 1, "Half": 1, "Not noted": 2}');
select t.is('with notes apart from amounts',t.food('cara',$$(r->'notes'->0->>'note')||'/'||(r->'notes'->1->>'note')||'/'||jsonb_array_length(r->'notes')$$),'Chicken soup/Toast only/2');
select t.is('and water by day, saying what is unknown',t.food('cara',$$r->'days'->1$$),'{"d": 2, "cups": 1.5, "meals": 2, "drinks": 2, "unknown": 1}');
select t.is('outsiders cannot read it',t.food('zoe','r'),'You are not on this team');
select t.is('nor signed-out visitors',t.act('nobody',format('select public.kappy_food_month(%L,%L)',t.id('care'),t.month())),'permission denied%');
select t.is('nothing is saved yet',t.food('ann',$$r->>'saved_at'$$),'none');
select kappy_private.save_food_months(t.day(1)+interval '1 month 3 days');
select t.is('a month is not saved while people can still correct it',(select count(*)::text from kappy_private.food_month_reports where team_id=t.id('care') and month=t.month()),'0');

select t.is('clearing starts off',t.food('ann',$$r->>'clearing'$$)||' '||t.due(),'false none');
select t.is('a caregiver cannot turn it on',t.act('ben',format('select public.kappy_set_photo_clearing(%L,true)',t.id('care'))),'Only the Care Steward%');
select t.is('the Care Steward can',t.act('ann',format('select public.kappy_set_photo_clearing(%L,true)',t.id('care'))),'ok 1');
select t.is('without a saved report a meal''s photo stays',t.due(),'p2');
select kappy_private.save_food_months();
select t.is('the report is saved',(select (saved_at is not null)::text from kappy_private.food_month_reports where team_id=t.id('care') and month=t.month()),'true');
select t.is('then old photos are due, new ones not',t.due(),'p1 p2');
insert into kappy_private.care_entry_history(team_id,kind,entry_id,author_id,action,actor,before) values(t.id('care'),'activity',t.id('m2'),t.id('ben'),'removed',t.id('ben'),jsonb_build_object('photo_after',t.path('ben','p2')));
select t.is('a meal that can still be restored keeps its photo',t.due(),'p1');
select t.is('the app cannot ask for the list',t.act('ann',$$select public.kappy_photos_to_clear('x')$$),'permission denied%');
delete from vault.decrypted_secrets;delete from net.calls;insert into vault.decrypted_secrets values('kappy_email_url','https://x.test/functions/v1/kappy-email'),('kappy_email_key','k');
select kappy_private.nightly_food_work();
select t.is('the nightly job calls the cleanup function',(select url from net.calls),'https://x.test/functions/v1/kappy-photo-cleanup');
create function t.wrong() returns text language plpgsql as $$ begin perform public.kappy_photos_to_clear('wrong'); return 'allowed'; exception when others then return sqlerrm; end $$;
select t.is('a wrong key is refused',t.wrong(),'Unauthorized');
select t.is('the right key gets the list',public.kappy_photos_to_clear('k')->>0,t.path('ben','p1'));
select public.kappy_photos_cleared('k');
select t.is('an entry keeps its photo while the file is there',(select (photo_before is not null)::text from public.kappy_activity_events where id=t.id('m1')),'true');
delete from storage.objects where name=t.path('ben','p1');select public.kappy_photos_cleared('k');
select t.is('once it is gone the entry stays, without it',(select (photo_before is null)::text||details from public.kappy_activity_events where id=t.id('m1')),'trueHalf · Chicken soup');
select t.is('and the report is unchanged',t.food('fay',$$r->>'meals'$$),'4');
select t.is('it can be turned off',t.act('ann',format('select public.kappy_set_photo_clearing(%L,false)',t.id('care')))||t.food('ann',$$r->>'clearing'$$),'ok 1false');
