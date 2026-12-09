-- Účtenky a faktury u plateb: soukromé úložiště souborů, do kterého smí jen členové dané skupiny.
-- Soubor leží na cestě <id skupiny>/<náhodné jméno>.<přípona>; podle první části cesty se ověřuje členství.

-- Smí přihlášený uživatel k souboru s touto cestou? (Člen skupiny, se splněným dvoufázovým ověřením jako všude jinde.)
create or replace function public.can_use_receipt(p_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare me uuid; gid uuid;
begin
  begin me := public.uid(); exception when others then return false; end;
  if me is null then return false; end if;
  begin gid := split_part(p_name, '/', 1)::uuid; exception when others then return false; end;
  return exists (select 1 from public.group_members m where m.group_id = gid and m.user_id = me);
end;
$$;
revoke execute on function public.can_use_receipt(text) from public, anon;
grant execute on function public.can_use_receipt(text) to authenticated;

-- Soukromý kbelík: nejvýš 6 MB na soubor, jen obrázky a PDF.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('uctenky', 'uctenky', false, 6291456, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "uctenky cteni" on storage.objects;
drop policy if exists "uctenky vlozeni" on storage.objects;
drop policy if exists "uctenky smazani" on storage.objects;
create policy "uctenky cteni" on storage.objects for select to authenticated
  using (bucket_id = 'uctenky' and public.can_use_receipt(name));
create policy "uctenky vlozeni" on storage.objects for insert to authenticated
  with check (bucket_id = 'uctenky' and public.can_use_receipt(name));
create policy "uctenky smazani" on storage.objects for delete to authenticated
  using (bucket_id = 'uctenky' and public.can_use_receipt(name));
