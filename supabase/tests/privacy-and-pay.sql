-- Run by run.sh against a throwaway local database. Every person here is made up.
\set QUIET on
create schema t;
create table t.ids(k text primary key,v uuid not null default gen_random_uuid());
insert into t.ids(k) values('ann'),('ben'),('cara'),('dan'),('eve'),('zoe');
create function t.id(k text) returns uuid language sql stable security definer as $$ select v from t.ids where ids.k=$1 $$;
-- Runs one statement as a signed-in person: 'ok <rows>' or the error text.
create function t.act(who text,stmt text) returns text language plpgsql as $$
declare n bigint; r text;
begin
 perform set_config('request.jwt.claims',case when who='nobody' then '' else json_build_object('sub',t.id(who))::text end,true);
 perform set_config('role',case when who='nobody' then 'anon' else 'authenticated' end,true);
 begin execute stmt; get diagnostics n=row_count; r:='ok '||n; exception when others then r:=sqlerrm; end;
 perform set_config('role','none',true);
 return r;
end $$;
create function t.is(label text,got text,want text) returns void language plpgsql as $$
begin
 if got is distinct from want and not coalesce(got like want,false) then raise exception 'FAILED: % (got "%", wanted "%")',label,got,want; end if;
 raise notice 'ok: %',label;
end $$;
grant usage on schema t to anon,authenticated;

insert into auth.users(id,email,raw_user_meta_data) select v,k||'@example.test',jsonb_build_object('kappy_display_name',initcap(k)) from t.ids;
insert into t.ids values('team'),('other'),('shift'),('future'),('begun'),('room'),('visit') on conflict do nothing;
insert into public.kappy_teams(id,name,created_by) values(t.id('team'),'Test house',t.id('ann')),(t.id('other'),'Other house',t.id('zoe'));
insert into public.kappy_members(team_id,user_id,role) values
 (t.id('team'),t.id('ann'),'admin'),(t.id('team'),t.id('dan'),'admin'),(t.id('team'),t.id('ben'),'caregiver'),(t.id('team'),t.id('cara'),'caregiver'),(t.id('other'),t.id('zoe'),'admin');
insert into public.kappy_calendar_entries(id,team_id,created_by,assigned_to,kind,status,starts_at,ends_at) values
 (t.id('shift'),t.id('team'),t.id('ann'),t.id('ben'),'shift','approved',now()-interval '2 days',now()-interval '40 hours'),
 (t.id('begun'),t.id('team'),t.id('ann'),t.id('ben'),'shift','approved',now()-interval '1 hour',now()+interval '7 hours'),
 (t.id('future'),t.id('team'),t.id('ann'),t.id('ben'),'shift','approved',now()+interval '2 days',now()+interval '56 hours');
insert into public.kappy_messages(team_id,author_id,body) values(t.id('team'),t.id('ann'),'Hello');
insert into public.kappy_wellbeing(team_id,author_id,observed_on,systolic) values(t.id('team'),t.id('ann'),current_date,120);

-- Pay
select t.is('work needs an admin-set rate',t.act('ben',$$insert into public.kappy_work_entries(team_id,worker_id,work_date,category,hours,hourly_rate) values(t.id('team'),t.id('ben'),current_date,'errand',2,500)$$),'An administrator needs to set%');
select t.is('caregiver cannot set a rate',t.act('ben',$$insert into public.kappy_billing_rates values(t.id('team'),t.id('ben'),500)$$),'%row-level security%');
select t.is('admin sets a rate',t.act('ann',$$insert into public.kappy_billing_rates values(t.id('team'),t.id('ben'),25)$$),'ok 1');
select t.is('caregiver submits work with their own rate',t.act('ben',$$insert into public.kappy_work_entries(team_id,worker_id,work_date,category,hours,hourly_rate) values(t.id('team'),t.id('ben'),current_date,'errand',2,500)$$),'ok 1');
select t.is('the admin rate wins and it waits for approval',(select hourly_rate||' '||status from public.kappy_work_entries),'25.00 pending');
select t.is('caregiver cannot send an approved status',t.act('ben',$$insert into public.kappy_work_entries(team_id,worker_id,work_date,category,hours,status) values(t.id('team'),t.id('ben'),current_date,'errand',2,'approved')$$),'permission denied%');
select t.is('caregiver cannot approve their own work',t.act('ben',$$select public.kappy_review_work_entry((select id from public.kappy_work_entries),true)$$),'%already reviewed%');
select t.is('another team''s admin cannot approve it',t.act('zoe',format('select public.kappy_review_work_entry(%L,true)',(select id from public.kappy_work_entries))),'%already reviewed%');
select t.is('admin approves work',t.act('ann',$$select public.kappy_review_work_entry((select id from public.kappy_work_entries),true)$$),'ok 1');
select t.is('work is approved by the admin',(select status||' '||(reviewed_by=t.id('ann')) from public.kappy_work_entries),'approved true');

create function t.amend(who text,h int) returns text language sql as $$ select t.act(who,format($q$insert into public.kappy_shift_amendments(shift_id,team_id,worker_id,actual_start,actual_end,reason)
 select id,team_id,assigned_to,starts_at,starts_at+interval '%s hours','Ran late' from public.kappy_calendar_entries where id=t.id('shift')
 on conflict(shift_id) do update set shift_id=excluded.shift_id,team_id=excluded.team_id,worker_id=excluded.worker_id,actual_start=excluded.actual_start,actual_end=excluded.actual_end,reason=excluded.reason$q$,h)) $$;
create function t.review(who text,h int,ok boolean) returns text language sql as $$ select t.act(who,format('select public.kappy_review_amendment(shift_id,actual_start,actual_start+interval ''%s hours'',%L) from public.kappy_shift_amendments',h,ok)) $$;
create function t.state() returns text language sql as $$ select status||' '||extract(epoch from actual_end-actual_start)::int/3600 from public.kappy_shift_amendments $$;
select t.is('caregiver reports 10 hours',t.amend('ben',10),'ok 1');
select t.is('it waits for approval',t.state(),'pending 10');
select t.is('caregiver cannot approve it',t.review('ben',10,true),'%already reviewed%');
select t.is('caregiver cannot set the status',t.act('ben',$$update public.kappy_shift_amendments set status='approved'$$),'permission denied%');
select t.is('a teammate cannot see it',t.act('cara','select * from public.kappy_shift_amendments'),'ok 0');
select t.is('admin cannot approve hours that changed since',t.review('ann',9,true),'%has been edited%');
select t.is('admin approves',t.review('ann',10,true),'ok 1');
select t.is('it is approved',t.state(),'approved 10');
select t.is('caregiver raises it after approval',t.amend('ben',14),'ok 1');
select t.is('that needs approval again',t.state(),'pending 14');
select t.is('admin declines',t.review('ann',14,false),'ok 1');
select t.is('it is declined',t.state(),'declined 14');
select t.is('admin corrects the hours directly',t.amend('ann',8),'ok 1');
select t.is('an admin correction counts at once',t.state(),'approved 8');

-- Faked records
create function t.entry(who text,kind text,status text) returns text language sql as $$ select t.act(who,format($q$insert into public.kappy_calendar_entries(team_id,created_by,kind,status,starts_at,ends_at,title) values(t.id('team'),t.id(%L),%L,%L,now(),now()+interval '1 day','Time off')$q$,who,kind,status)) $$;
select t.is('time off cannot arrive approved',t.entry('ben','request','approved'),'%row-level security%');
select t.is('time off arrives pending',t.entry('ben','request','pending'),'ok 1');
select t.is('an unavailable day still saves',t.entry('ben','unavailable','recorded'),'ok 1');
select t.is('an event still saves without a status',t.act('ben',$$insert into public.kappy_calendar_entries(team_id,created_by,kind,starts_at,ends_at,title) values(t.id('team'),t.id('ben'),'event',now(),now()+interval '1 hour','Visit')$$),'ok 1');
select t.is('caregiver cannot add a shift',t.entry('ben','shift','recorded'),'%row-level security%');
select t.is('admin still adds approved shifts',t.entry('ann','shift','approved'),'ok 1');
select t.is('caregiver submits a week',t.act('ben',$$insert into public.kappy_weekly_submissions(team_id,worker_id,week_start) values(t.id('team'),t.id('ben'),current_date)$$),'ok 1');
create function t.pay(extra text,val text) returns text language sql as $$ select t.act('ann',format($q$insert into public.kappy_payments(team_id,worker_id,week_start,amount,check_number,written_on,delivery_note,recorded_by%s) values(t.id('team'),t.id('ben'),current_date,100,'101',current_date,'Kitchen',t.id('ann')%s)$q$,extra,val)) $$;
select t.is('a check cannot arrive marked received',t.pay(',received_at',',now()'),'permission denied%');
select t.is('admin records a check',t.pay('',''),'ok 1');
select t.is('admin cannot confirm it for the caregiver',t.act('ann','update public.kappy_payments set received_at=now()'),'ok 0');
select t.is('caregiver confirms the check',t.act('ben','update public.kappy_payments set received_at=now()'),'ok 1');
select t.is('messages cannot be backdated',t.act('ben',$$insert into public.kappy_messages(team_id,author_id,body,created_at) values(t.id('team'),t.id('ben'),'x','2020-01-01')$$),'permission denied%');
select t.is('messages still send',t.act('ben',$$insert into public.kappy_messages(team_id,author_id,channel,conversation_id,body) values(t.id('team'),t.id('ben'),'general',null,'Hi')$$),'ok 1');
select t.is('check-ins, activity and expenses still save',
 t.act('ben',$$insert into public.kappy_wellbeing(team_id,author_id,observed_on,mood,steps) values(t.id('team'),t.id('ben'),current_date,'good',10)$$)
 ||t.act('ben',$$insert into public.kappy_activity_events(team_id,author_id,activity_key,activity_label,occurred_at) values(t.id('team'),t.id('ben'),'meal','Meal',now())$$)
 ||t.act('ben',$$insert into public.kappy_expenses(team_id,worker_id,spent_on,category,amount,description,receipt_path) values(t.id('team'),t.id('ben'),current_date,'groceries',5,'Milk',null)$$)
 ||t.act('ann',$$insert into public.kappy_billing_statements(team_id,period_end,snapshot,approved_by) values(t.id('team'),now(),'{}',t.id('ann'))$$),'ok 1ok 1ok 1ok 1');

-- Join requests
create function t.token() returns text language sql as $$ select token::text from public.kappy_team_links where team_id=t.id('team') $$;
create function t.join(who text,name text,tok text) returns text language sql as $$ select t.act(who,format('select public.kappy_request_join(%L,%L)',tok,name)) $$;
select t.is('caregiver cannot make a link',t.act('ben',$$select public.kappy_team_link(t.id('team'))$$),'Admin required');
select t.is('admin makes a link',t.act('ann',$$select public.kappy_team_link(t.id('team'))$$),'ok 1');
select t.is('it lasts 14 days',(select (expires_at between now()+interval '13 days' and now()+interval '14 days')::text from public.kappy_team_links),'true');
select t.is('Eve asks to join as "Cara"',t.join('eve','Cara',t.token()),'ok 1');
select t.is('admin sees the real sign-in email',(select t.act('ann',$q$do $d$ begin if (select contact from public.kappy_pending_requests(t.id('team')))<>'eve@example.test' then raise exception 'wrong contact'; end if; end $d$$q$)),'ok 0');
select t.is('caregivers cannot see it',t.act('ben',$$select * from public.kappy_pending_requests(t.id('team'))$$),'ok 0');
select t.is('admin declines Eve',t.act('ann',$$select public.kappy_review_join(t.id('team'),t.id('eve'),false)$$),'ok 1');
create table t.old as select t.token() tok;
update public.kappy_team_links set expires_at=now()-interval '1 minute';
select t.is('an expired link is refused',t.join('zoe','Zoe',t.token()),'%expired%');
select t.is('asking for the link again makes a new one',t.act('ann',$$select public.kappy_team_link(t.id('team'))$$),'ok 1');
select t.is('the old link stays dead',t.join('zoe','Zoe',(select tok from t.old)),'%expired%');

-- Removing a member
select t.is('Ben starts a private chat with Cara',t.act('ben',$$select public.kappy_create_conversation(t.id('team'),'Ben / Cara',array[t.id('cara')])$$),'ok 1');
insert into storage.objects(bucket_id,name) values('kappy-receipts',t.id('team')||'/'||t.id('ben')||'/milk.jpg');
create function t.sees(who text) returns text language sql as $$
 select string_agg(tbl||'='||replace(t.act(who,'select * from '||tbl||case when tbl like 'storage%' then '' else ' where team_id=t.id(''team'')' end),'ok ',''),' ' order by tbl)
 from unnest(array['public.kappy_members','public.kappy_calendar_entries','public.kappy_messages','public.kappy_wellbeing','public.kappy_activity_events','public.kappy_conversations','public.kappy_work_entries','public.kappy_expenses','public.kappy_shift_amendments','public.kappy_payments','public.kappy_notifications','public.kappy_weekly_submissions','storage.objects']) tbl $$;
select t.is('before removal Ben sees team records',(t.sees('ben') !~ '=0')::text,'true');
select t.is('caregiver cannot remove anyone',t.act('ben',$$select public.kappy_remove_member(t.id('team'),t.id('cara'))$$),'Admin required');
select t.is('another team''s admin cannot either',t.act('zoe',$$select public.kappy_remove_member(t.id('team'),t.id('ben'))$$),'Admin required');
select t.is('admin cannot remove themselves',t.act('ann',$$select public.kappy_remove_member(t.id('team'),t.id('ann'))$$),'You cannot remove yourself');
select t.is('admin removes Ben',t.act('ann',$q$do $d$ begin if public.kappy_remove_member(t.id('team'),t.id('ben'))<>1 then raise exception 'wrong shift count'; end if; end $d$$q$),'ok 0');
select t.is('Ben now sees nothing',(select coalesce(string_agg(x,' '),'nothing') from unnest(string_to_array(t.sees('ben'),' ')) x where x !~ '=0$'),'nothing');
select t.is('Ben cannot post',t.act('ben',$$insert into public.kappy_messages(team_id,author_id,body) values(t.id('team'),t.id('ben'),'x')$$),'%row-level security%');
select t.is('Ben cannot change hours',t.amend('ben',20),'ok 0');
select t.is('Ben cannot use the old link',t.join('ben','Ben',(select tok from t.old)),'%expired%');
select t.is('his upcoming shift is open, his current and past ones keep his name',(select string_agg(k,' ' order by k) from t.ids join public.kappy_calendar_entries c on c.id=ids.v where c.assigned_to=t.id('ben')),'begun shift');
select t.is('his history and rate are kept',(select (select count(*) from public.kappy_work_entries)||' '||(select count(*) from public.kappy_billing_rates)),'1 1');
select t.is('he leaves the member list but stays on the admin roster',
 (select t.act('ann',$q$do $d$ begin if exists(select 1 from public.kappy_member_directory(t.id('team')) where display_name='Ben') or not exists(select 1 from public.kappy_team_roster(t.id('team')) where display_name='Ben' and not active) then raise exception 'wrong lists'; end if; end $d$$q$)),'ok 0');
select t.is('the roster is admin-only',t.act('cara',$$select * from public.kappy_team_roster(t.id('team'))$$),'ok 0');
select t.is('nobody can assign him a new shift',t.act('ann',$$insert into public.kappy_calendar_entries(team_id,created_by,assigned_to,kind,status,starts_at,ends_at) values(t.id('team'),t.id('ann'),t.id('ben'),'shift','approved',now(),now()+interval '1 hour')$$),'%row-level security%');
select t.is('he can ask again with a new link',t.act('ann',$$select public.kappy_team_link(t.id('team'))$$)||t.join('ben','Ben',t.token()),'ok 1ok 1');
select t.is('and still sees nothing while waiting',t.act('ben',$$select * from public.kappy_messages$$),'ok 0');
select t.is('admin lets him back',t.act('ann',$$select public.kappy_review_join(t.id('team'),t.id('ben'),true)$$),'ok 1');
select t.is('and he is a member again',(select active::text from public.kappy_members where user_id=t.id('ben')),'true');
select t.is('a removed admin loses admin powers',t.act('ann',$$select public.kappy_remove_member(t.id('team'),t.id('dan'))$$)||t.act('dan',$$select public.kappy_remove_member(t.id('team'),t.id('cara'))$$),'ok 1Admin required');
select t.is('signed-out visitors see nothing',t.act('nobody','select * from public.kappy_activity_events')||t.act('nobody','select * from public.kappy_messages'),'permission denied%permission denied%');
select t.is('other teams see nothing',(select count(*)::text from unnest(string_to_array(t.sees('zoe'),' ')) x where x !~ '=0$'),'0');
