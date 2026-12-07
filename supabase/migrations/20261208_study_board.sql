-- 자료실 멤버 게시판: 글 · 댓글 · 첨부파일
-- 승인된 멤버만 읽고 쓸 수 있습니다. 수정은 작성자만, 삭제는 작성자와 운영자가 할 수 있습니다.

-- 정책에서 쓰는 권한 확인 함수 (API 로 노출되지 않는 별도 스키마)
create schema if not exists study_private;
revoke all on schema study_private from public;
grant usage on schema study_private to authenticated;

create or replace function study_private.is_approved() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.study_members where user_id = (select auth.uid()) and status = 'approved');
$$;
create or replace function study_private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.study_members where user_id = (select auth.uid()) and status = 'approved' and is_admin);
$$;
revoke all on all functions in schema study_private from public, anon;
grant execute on all functions in schema study_private to authenticated;

-- 글
create table public.study_posts (
  id bigint generated always as identity primary key,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  body text not null check (char_length(btrim(body)) between 1 and 10000),
  -- [{ "path": "<user_id>/<랜덤>.pdf", "name": "원래 파일명.pdf", "size": 12345 }] 최대 5개
  files jsonb not null default '[]'::jsonb
    check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index study_posts_created_idx on public.study_posts (created_at desc);
create index study_posts_author_idx on public.study_posts (author_id);

-- 댓글
create table public.study_comments (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.study_posts(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index study_comments_post_idx on public.study_comments (post_id, created_at);
create index study_comments_author_idx on public.study_comments (author_id);

-- 작성자 · 시각은 서버가 채웁니다 (브라우저가 보낸 값은 무시)
create or replace function study_private.board_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  if tg_op = 'INSERT' then
    select name into v_name from public.study_members where user_id = (select auth.uid()) and status = 'approved';
    if v_name is null then raise exception '승인된 멤버만 글을 쓸 수 있습니다'; end if;
    new.author_id := (select auth.uid());
    new.author_name := v_name;
    new.created_at := now();
  else
    new.author_id := old.author_id;
    new.author_name := old.author_name;
    new.created_at := old.created_at;
    if tg_table_name = 'study_comments' then new.post_id := old.post_id; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- 첨부 목록 검사: 본인 폴더의 파일만, 항목 모양 고정
create or replace function study_private.board_files_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f jsonb;
begin
  for f in select * from jsonb_array_elements(new.files) loop
    if jsonb_typeof(f) <> 'object'
       or (select count(*) from jsonb_object_keys(f)) <> 3
       or jsonb_typeof(f->'path') <> 'string' or jsonb_typeof(f->'name') <> 'string' or jsonb_typeof(f->'size') <> 'number'
       or f->>'path' !~ ('^' || new.author_id::text || '/[A-Za-z0-9_-]{8,64}(\.[A-Za-z0-9]{1,8})?$')
       or char_length(f->>'name') not between 1 and 200
       or (f->>'size')::numeric not between 0 and 10485760 then
      raise exception '첨부파일 정보가 올바르지 않습니다';
    end if;
  end loop;
  return new;
end $$;
revoke all on function study_private.board_stamp() from public, anon, authenticated;
revoke all on function study_private.board_files_check() from public, anon, authenticated;

create trigger study_posts_stamp before insert or update on public.study_posts
  for each row execute function study_private.board_stamp();
create trigger study_posts_files after insert or update of files on public.study_posts
  for each row execute function study_private.board_files_check();
create trigger study_comments_stamp before insert or update on public.study_comments
  for each row execute function study_private.board_stamp();

-- 권한: 익명은 아무것도 못 하고, 로그인 사용자는 정책 안에서만
alter table public.study_posts enable row level security;
alter table public.study_comments enable row level security;
revoke all on public.study_posts, public.study_comments from anon, authenticated;
grant select, insert, delete on public.study_posts, public.study_comments to authenticated;
grant update (title, body, files) on public.study_posts to authenticated;
grant update (body) on public.study_comments to authenticated;

create policy "멤버 글 읽기" on public.study_posts for select to authenticated
  using ((select study_private.is_approved()));
create policy "멤버 글 쓰기" on public.study_posts for insert to authenticated
  with check ((select study_private.is_approved()));
create policy "본인 글 수정" on public.study_posts for update to authenticated
  using (author_id = (select auth.uid()) and (select study_private.is_approved()))
  with check (author_id = (select auth.uid()));
create policy "본인 글 · 운영자 삭제" on public.study_posts for delete to authenticated
  using ((author_id = (select auth.uid()) and (select study_private.is_approved())) or (select study_private.is_admin()));

create policy "멤버 댓글 읽기" on public.study_comments for select to authenticated
  using ((select study_private.is_approved()));
create policy "멤버 댓글 쓰기" on public.study_comments for insert to authenticated
  with check ((select study_private.is_approved()));
create policy "본인 댓글 수정" on public.study_comments for update to authenticated
  using (author_id = (select auth.uid()) and (select study_private.is_approved()))
  with check (author_id = (select auth.uid()));
create policy "본인 댓글 · 운영자 삭제" on public.study_comments for delete to authenticated
  using ((author_id = (select auth.uid()) and (select study_private.is_approved())) or (select study_private.is_admin()));

-- 첨부파일 저장소: 비공개 버킷, 10MB, 허용 형식만
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('study-board', 'study-board', false, 10485760, array[
  'application/pdf', 'text/plain', 'text/markdown', 'text/csv',
  'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'application/zip', 'application/x-zip-compressed',
  'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/x-hwp', 'application/haansofthwp', 'application/vnd.hancom.hwp', 'application/vnd.hancom.hwpx',
  'application/octet-stream'
])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "게시판 첨부 읽기" on storage.objects for select to authenticated
  using (bucket_id = 'study-board' and (select study_private.is_approved()));
create policy "게시판 첨부 올리기 (본인 폴더)" on storage.objects for insert to authenticated
  with check (bucket_id = 'study-board' and (select study_private.is_approved())
              and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "게시판 첨부 삭제 (본인 · 운영자)" on storage.objects for delete to authenticated
  using (bucket_id = 'study-board'
         and (((storage.foldername(name))[1] = (select auth.uid())::text and (select study_private.is_approved()))
              or (select study_private.is_admin())));
