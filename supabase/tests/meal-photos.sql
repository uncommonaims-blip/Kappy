-- Checks migrations/20261231180000_meal_photos.sql in team "care": ann is Care Steward, fay family, ben and cara caregivers, zoe is outside.
\set QUIET on
insert into t.ids(k) values('meal'),('snack'),('p1'),('p2'),('p3'),('p4') on conflict do nothing;
insert into public.kappy_activity_events(id,team_id,author_id,activity_key,activity_label) values
 (t.id('meal'),t.id('care'),t.id('ben'),'meal','Ate a meal'),(t.id('snack'),t.id('care'),t.id('ben'),'water','Had water');
create function t.path(who text,p text) returns text language sql stable as $$ select t.id('care')||'/'||t.id(who)||'/'||t.id(p)||'.jpg' $$;
create function t.upload(who text,owner text,p text) returns text language sql as $$ select t.act(who,format('insert into storage.objects(bucket_id,name) values(%L,%L)','kappy-meal-photos',t.path(owner,p))) $$;
create function t.photo(who text,k text,w text,path text) returns text language sql as $$ select t.act(who,format('select public.kappy_set_meal_photo(%L,%L,%L)',t.id(k),w,path)) $$;
create function t.look(who text,path text) returns text language sql as $$ select t.act(who,format('select 1 from storage.objects where bucket_id=%L and name=%L','kappy-meal-photos',path)) $$;
create function t.drop(who text,path text) returns text language sql as $$ select t.act(who,format('delete from storage.objects where bucket_id=%L and name=%L','kappy-meal-photos',path)) $$;
create function t.meal(expr text) returns text language plpgsql as $$ declare r text; begin execute 'select ('||expr||')::text from public.kappy_activity_events where id=t.id(''meal'')' into r; return coalesce(r,'gone'); end $$;

select t.is('the photo store is private',(select public::text from storage.buckets where id='kappy-meal-photos'),'false');
select t.is('a caregiver uploads',t.upload('ben','ben','p1'),'ok 1');
select t.is('not under another name',t.upload('ben','cara','p1'),'%row-level security%');
select t.is('nor from outside the team',t.upload('zoe','zoe','p1'),'%row-level security%');
select t.is('nor signed out',t.upload('nobody','ben','p1'),'%denied%');
select t.is('nor under an odd name',t.act('ben',$$insert into storage.objects(bucket_id,name) values('kappy-meal-photos','x/../y.jpg')$$),'%row-level security%');
select t.is('teammates do not see it until it is on a meal',t.look('cara',t.path('ben','p1')),'ok 0');
select t.is('it goes on the meal',t.photo('ben','meal','before',t.path('ben','p1')),'ok 1');
select t.is('then the team sees it',t.look('cara',t.path('ben','p1'))||t.look('fay',t.path('ben','p1')),'ok 1ok 1');
select t.is('outsiders and visitors do not',t.look('zoe',t.path('ben','p1'))||t.look('nobody',t.path('ben','p1')),'ok 0%');
select t.is('adding a photo is not a correction',(select coalesce(corrected_at::text,'none') from public.kappy_activity_events where id=t.id('meal')),'none');
select t.is('a photo in use cannot be deleted',t.drop('ben',t.path('ben','p1')),'ok 0');
select t.is('only meals take photos',t.photo('ben','snack','before',t.path('ben','p1')),'Photos can only%');
select t.is('a missing upload is refused',t.photo('ben','meal','after',t.path('ben','p2')),'The photo did not%');
select t.is('someone else''s upload is refused',t.photo('cara','meal','after',t.path('ben','p1')),'The photo did not%');
select t.is('photos are not set around the rules',t.act('ben',$$update public.kappy_activity_events set photo_after='x'$$),'permission denied%');

select t.is('a teammate finishes the record',t.upload('cara','cara','p2')||t.photo('cara','meal','after',t.path('cara','p2')),'ok 1ok 1');
select t.is('but cannot replace a photo',t.upload('cara','cara','p3')||t.photo('cara','meal','before',t.path('cara','p3')),'ok 1You cannot change%');
select t.is('or take one off',t.photo('cara','meal','before',null),'You cannot change%');
select t.is('and can clean up the unused upload',t.drop('ben',t.path('cara','p3'))||t.drop('cara',t.path('cara','p3')),'ok 0ok 1');
select t.is('an outsider can do nothing',t.photo('zoe','meal','before',null),'This meal is no longer%');

select t.is('removing the meal hides its photos from teammates',t.gone('ben','activity','meal')||t.look('fay',t.path('ben','p1')),'ok 1ok 0');
select t.is('the Care Steward still sees them',t.look('ann',t.path('ben','p1')),'ok 1');
select t.is('they are kept for restoring',t.drop('ben',t.path('ben','p1')),'ok 0');
select t.is('restoring brings both back',t.act('ben',format('select public.kappy_restore_care_entry(%s)',(select max(id) from kappy_private.care_entry_history where action='removed')))||t.meal($$photo_before=t.path('ben','p1') and photo_after=t.path('cara','p2')$$),'ok 1true');

select t.is('the author replaces a photo',t.upload('ben','ben','p4')||t.photo('ben','meal','before',t.path('ben','p4')),'ok 1ok 1');
select t.is('and that is marked and kept',(select (corrected_by=t.id('ben'))::text from public.kappy_activity_events where id=t.id('meal'))||(select (before->>'photo_before'=t.path('ben','p1'))::text from kappy_private.care_entry_history order by id desc limit 1),'truetrue');
select t.is('a replaced photo is out of the team''s sight',t.look('fay',t.path('ben','p1'))||t.drop('ben',t.path('ben','p1')),'ok 0ok 0');
select t.is('correcting the meal keeps its photos',t.act('ben',format('select public.kappy_correct_activity(%L,now(),null,%L)',t.id('meal'),'Half'))||t.meal('photo_before is not null'),'ok 1true');
select t.is('the Care Steward takes a photo off',t.photo('ann','meal','after',null)||t.meal('photo_after is null'),'ok 1true');
update public.kappy_activity_events set created_at=now()-interval '2 days' where id=t.id('meal');
select t.is('a teammate has a day to add one',t.photo('cara','meal','after',t.path('cara','p2')),'You cannot change%');
update public.kappy_members set active=false where team_id=t.id('care') and user_id=t.id('ben');
select t.is('someone who left sees nothing',t.look('ben',t.path('ben','p4'))||t.photo('ben','meal','before',null),'ok 0This meal%');
update public.kappy_members set active=true where team_id=t.id('care') and user_id=t.id('ben');
