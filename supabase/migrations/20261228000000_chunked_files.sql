-- Let people a file is shared with read the parts of a chunked file.
-- Files over 45 MB are stored as "<storage_path>/0", "<storage_path>/1", ...
-- with storage_path = "<owner uuid>/chunked/<uuid>-<n parts>"
-- (see lib/file-storage.ts). Owners are already covered by the "read own",
-- "upload to own folder" and "delete own" policies.
create or replace function private.can_read_shared_object(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.files f
    join public.file_access fa on fa.file_id = f.id
    where f.storage_path in (
        object_name,
        -- Null, so no match, unless object_name is a part of a chunked file.
        substring(object_name from '^([0-9a-f-]{36}/chunked/[0-9a-f-]{36}-[2-9])/[0-8]$')
      )
      and split_part(object_name, '/', 1) = f.owner_id::text
      and fa.user_id = (select auth.uid())
  );
$$;
