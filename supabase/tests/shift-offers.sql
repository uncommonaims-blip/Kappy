-- Checks migrations/20261228200000_shift_offers.sql. Runs after shift-approval.sql and uses its helpers. Every person here is made up.
\set QUIET on
insert into s.ids(k) values('fay'),('open'),('clash'),('bens'),('off2'),('off3'),('past');
insert into auth.users(id,email,raw_user_meta_data) values(s.id('fay'),'fay@example.test','{"kappy_display_name":"Fay"}');
update public.kappy_members set active=true where team_id=s.id('team');
insert into public.kappy_members(team_id,user_id,role) values(s.id('team'),s.id('fay'),'family');
delete from public.kappy_calendar_entries where team_id=s.id('team');delete from public.kappy_notifications where team_id=s.id('team');
insert into public.kappy_calendar_entries(id,team_id,created_by,assigned_to,kind,status,starts_at,ends_at) values
 (s.id('open'),s.id('team'),s.id('ann'),null,'shift','approved',s.at(8),s.at(20)),
 (s.id('clash'),s.id('team'),s.id('ann'),s.id('dan'),'shift','approved',s.at(18),s.at(30)),
 (s.id('bens'),s.id('team'),s.id('ann'),s.id('ben'),'shift','approved',s.at(32),s.at(44)),
 (s.id('past'),s.id('team'),s.id('ann'),null,'shift','approved',now()-interval '1 hour',now()+interval '1 hour');
create function s.offer(who text,shift text,variadic people text[]) returns text language sql as $$
 select s.act(who,format('select public.kappy_offer_shift(%L,%L)',s.id(shift),(select array_agg(s.id(p)) from unnest(people) p))) $$;
create function s.answer(who text,shift text,yes boolean) returns text language sql as $$ select s.act(who,format('select public.kappy_answer_offer(%L,%L)',s.id(shift),yes)) $$;
create function s.assign(who text,shift text,person text) returns text language sql as $$ select s.act(who,format('select public.kappy_assign_open_shift(%L,%L)',s.id(shift),s.id(person))) $$;
create function s.offers(shift text) returns text language sql as $$ select coalesce(string_agg(k||'='||answer,' ' order by k),'none') from public.kappy_shift_offers join s.ids on v=user_id where shift_id=s.id(shift) $$;
-- What people were told since the last time this was asked.
create function s.told() returns text language plpgsql as $$ declare r text; begin
 select coalesce(string_agg(k||': '||title,', ' order by k,title),'nobody') into r from public.kappy_notifications join s.ids on v=recipient_id where team_id=s.id('team');
 delete from public.kappy_notifications where team_id=s.id('team');return r; end $$;

select s.is('a caregiver cannot ask',s.offer('ben','open','cara'),'Only the Care Steward%');
select s.is('another team''s Care Steward cannot ask',s.offer('zoe','open','cara'),'Only the Care Steward%');
select s.is('a started shift cannot be offered',s.offer('ann','past','cara'),'This shift has started%');
select s.is('the Care Steward asks everyone',s.offer('ann','open','ben','cara','dan','fay','zoe'),'ok 1');
select s.is('family, outsiders and anyone working then are skipped',s.offers('open'),'ben=waiting cara=waiting');
select s.is('those asked are told',s.told(),'ben: Can you take a shift?, cara: Can you take a shift?');
select s.is('asking again',s.offer('ann','open','ben','cara'),'ok 1');
select s.is('tells nobody twice',s.told(),'nobody');
select s.is('a caregiver sees only their own offer',s.act('ben','select * from public.kappy_shift_offers'),'ok 1');
select s.is('the Care Steward sees both',s.act('ann','select * from public.kappy_shift_offers'),'ok 2');
select s.is('other teams see none',s.act('zoe','select * from public.kappy_shift_offers'),'ok 0');
select s.is('nobody can write an answer directly',s.act('ben',$$update public.kappy_shift_offers set answer='yes'$$)||s.act('ben',$$insert into public.kappy_shift_offers(shift_id,user_id,team_id) values(s.id('bens'),s.id('ben'),s.id('team'))$$),'permission denied%permission denied%');
select s.is('someone not asked cannot answer',s.answer('dan','open',true),'This shift is no longer open');
select s.is('Ben says no',s.answer('ben','open',false),'ok 1');
select s.is('one no is not news yet',s.told(),'nobody');
select s.is('Cara says no',s.answer('cara','open',false),'ok 1');
select s.is('now the Care Steward is told',s.told(),'ann: Everyone asked said no to a shift');
select s.is('Cara changes to yes, twice',s.answer('cara','open',true)||s.answer('cara','open',true),'ok 1ok 1');
select s.is('the Care Steward is told once',s.told(),'ann: Cara can take a shift');
select s.is('a yes does not assign the shift',(select coalesce(assigned_to::text,'open') from public.kappy_calendar_entries where id=s.id('open')),'open');
select s.is('Ben says yes too',s.answer('ben','open',true),'ok 1');
select s.is('a caregiver cannot assign',s.assign('ben','open','ben'),'Only the Care Steward%');
select s.is('nobody gets two shifts at once',s.assign('ann','open','dan'),'That person is already working%');
select s.is('an outsider cannot be assigned',s.assign('ann','open','zoe'),'That person is no longer%');
select s.told() \g /dev/null
select s.is('the Care Steward picks Cara',s.assign('ann','open','cara'),'ok 1');
select s.is('Cara has it and the asking is over',s.offers('open')||' '||(select (assigned_to=s.id('cara'))::text from public.kappy_calendar_entries where id=s.id('open')),'none true');
select s.is('Cara and Ben are told',s.told(),'ben: A shift you said yes to is no longer open, cara: You have a new shift');
select s.is('it cannot be assigned again',s.assign('ann','open','ben'),'This shift is no longer open%');
select s.is('a late answer is refused',s.answer('ben','open',true),'This shift is no longer open');

-- Asking while a day-off request is waiting
create function s.ask_off(k text) returns void language sql as $$ insert into public.kappy_calendar_entries(id,team_id,created_by,kind,status,starts_at,ends_at) values(s.id(k),s.id('team'),s.id('ben'),'request','pending',s.at(24),s.at(48)-interval '1 second') $$;
create function s.decide2(k text,ok boolean,person text) returns text language sql as $$ select s.act('ann',format('select public.kappy_decide_request(%L,%L,%L,%L,%L)',s.id(k),ok,s.at(24),s.at(48),jsonb_build_array(jsonb_build_object('shift',s.id('bens'),'to',s.id(person))))) $$;
select s.ask_off('off2') \g /dev/null
select s.is('Ben himself is not asked to cover his shift',s.offer('ann','bens','ben','cara')||' '||s.offers('bens'),'ok 1 cara=waiting');
select s.is('someone removed after being asked cannot answer',s.act('ann',$$select public.kappy_remove_member(s.id('team'),s.id('cara'))$$)||' '||s.answer('cara','bens',true),'ok 1 This shift is no longer open');
update public.kappy_members set active=true where user_id=s.id('cara');
select s.is('Cara says yes',s.answer('cara','bens',true),'ok 1');
select s.told() \g /dev/null
select s.is('declining the request ends the asking',s.decide2('off2',false,'ben')||' '||s.offers('bens'),'ok 1 none');
select s.is('and Cara is told',s.told(),'%cara: A shift you said yes to is no longer open%');
select s.ask_off('off3') \g /dev/null
select s.is('asked again for a new request',s.offer('ann','bens','cara','dan')||s.answer('cara','bens',true),'ok 1ok 1');
select s.told() \g /dev/null
select s.is('approving with Cara moves the shift and ends the asking',s.decide2('off3',true,'cara')||' '||s.offers('bens'),'ok 1 none');
select s.is('Cara hears once, and Dan nothing',s.told(),'ben: Schedule request approved, cara: You have a new shift');
