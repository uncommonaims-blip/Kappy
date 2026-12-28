-- DRAFT: not applied to the live project. Apply before publishing the matching app version.
-- Deciding a schedule request and changing the shifts it affects happen together, or not at all.
-- p_from and p_to are the requested days in the approver's time zone. p_changes lists every upcoming shift the
-- requester has in those days: [{"shift":"<id>","to":"<member id>"}], with a null "to" for an open shift, or the
-- requester's own id to leave the shift as it is.
create function public.kappy_decide_request(p_request uuid,p_approve boolean,p_from timestamptz default null,p_to timestamptz default null,p_changes jsonb default '[]') returns void
language plpgsql security definer set search_path='' as $$
declare r public.kappy_calendar_entries; s public.kappy_calendar_entries; c record;
begin
 select * into r from public.kappy_calendar_entries where id=p_request and kind='request';
 if r.id is null or not kappy_private.is_admin(r.team_id) then raise exception 'Only the Care Steward can decide this request'; end if;
 -- One decision at a time per team, so two approvals cannot give one person overlapping shifts.
 perform 1 from public.kappy_teams where id=r.team_id for update;
 update public.kappy_calendar_entries set status=case when p_approve then 'approved' else 'declined' end where id=p_request and status='pending';
 if not found then raise exception 'This request was already decided. Refresh and try again.'; end if;
 if not p_approve then return; end if;
 if p_from is null or p_to is null or p_from>r.starts_at or p_to<r.ends_at then raise exception 'The requested days are missing'; end if;
 if exists(select 1 from public.kappy_calendar_entries e where e.team_id=r.team_id and e.kind='shift' and e.status='approved' and e.assigned_to=r.created_by
   and e.starts_at>now() and e.starts_at<p_to and e.ends_at>p_from and not exists(select 1 from jsonb_array_elements(p_changes) x where (x->>'shift')::uuid=e.id))
  then raise exception 'The schedule changed since you opened this. Refresh and try again.'; end if;
 for c in select (x->>'shift')::uuid as shift,(x->>'to')::uuid as person from jsonb_array_elements(p_changes) x loop
  select * into s from public.kappy_calendar_entries where id=c.shift for update;
  if s.id is null or s.team_id<>r.team_id or s.kind<>'shift' or s.status<>'approved' or s.assigned_to is distinct from r.created_by
   or s.starts_at<=now() or s.starts_at>=p_to or s.ends_at<=p_from
   then raise exception 'The schedule changed since you opened this. Refresh and try again.'; end if;
  continue when c.person=r.created_by;
  if c.person is not null then
   if not exists(select 1 from public.kappy_member_directory(r.team_id) m where m.user_id=c.person) then raise exception 'That person is no longer on the team'; end if;
   if exists(select 1 from public.kappy_calendar_entries e where e.team_id=r.team_id and e.kind='shift' and e.status='approved' and e.assigned_to=c.person and e.starts_at<s.ends_at and e.ends_at>s.starts_at)
    then raise exception 'That person is already working then'; end if;
  end if;
  update public.kappy_calendar_entries set assigned_to=c.person where id=s.id;
  if c.person<>auth.uid() then
   insert into public.kappy_notifications(team_id,recipient_id,kind,title,body) values(r.team_id,c.person,'schedule_decision','You have a new shift','Open Calendar to see it.');
  end if;
 end loop;
end $$;
revoke all on function public.kappy_decide_request(uuid,boolean,timestamptz,timestamptz,jsonb) from public,anon;
grant execute on function public.kappy_decide_request(uuid,boolean,timestamptz,timestamptz,jsonb) to authenticated;
