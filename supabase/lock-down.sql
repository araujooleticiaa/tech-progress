-- Locks every table of the site to ONE account (row level security).
-- Run in Supabase › SQL Editor, AFTER: (1) your user exists, (2) sign-ups are off, (3) the login code is live on the site.
-- Change the email below if your login email is different.

do $$
declare t record; pol record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t.tablename loop
      execute format('drop policy %I on public.%I', pol.policyname, t.tablename);
    end loop;
    execute format($p$create policy owner_only on public.%I for all to authenticated
      using ((auth.jwt() ->> 'email') = 'contatoleticiaaraujo@gmail.com')
      with check ((auth.jwt() ->> 'email') = 'contatoleticiaaraujo@gmail.com')$p$, t.tablename);
    execute format('revoke all on public.%I from anon', t.tablename);
  end loop;
end $$;

-- Check: every table should show rowsecurity = true and one policy "owner_only".
select c.relname as table, c.relrowsecurity as rowsecurity, count(p.policyname) as policies
from pg_class c join pg_namespace n on n.oid = c.relnamespace
left join pg_policies p on p.tablename = c.relname and p.schemaname = 'public'
where n.nspname = 'public' and c.relkind = 'r'
group by c.relname, c.relrowsecurity order by 1;

-- UNDO (only if something goes wrong — opens the tables again to the public key):
-- do $$ declare t record; begin
--   for t in select tablename from pg_tables where schemaname='public' loop
--     execute format('drop policy if exists owner_only on public.%I', t.tablename);
--     execute format('grant all on public.%I to anon', t.tablename);
--     execute format('create policy open_again on public.%I for all to anon, authenticated using (true) with check (true)', t.tablename);
--   end loop; end $$;
