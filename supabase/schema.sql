-- AI Tech 스터디: 카카오 로그인 + 운영자 승인 (Supabase 프로젝트 ai-glossary)
-- 적용된 마이그레이션: study_kakao_auth_approval, study_progress_24_sessions
create table public.study_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  org text check (char_length(org) <= 30),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  approved_at timestamptz
);
create table public.study_progress (
  member_id uuid not null references public.study_members(id) on delete cascade,
  week smallint not null check (week between 1 and 24),  -- 세션 번호 (v1.1부터 24세션, v1.0은 16주차)
  notes_done boolean not null default false,
  lab_done boolean not null default false,
  quiz_score smallint,
  quiz_total smallint,
  updated_at timestamptz not null default now(),
  primary key (member_id, week)
);
-- RLS: 본인 행 select만 허용. 쓰기는 아래 security definer 함수로만 (authenticated 전용)
-- study_join(name, org)            가입 신청 → pending
-- study_save(week, notes, lab, score, total)   승인 멤버만
-- study_dashboard()                승인 멤버만, 승인된 멤버 현황
-- study_admin_members()            운영자만, 전체 신청 목록
-- study_set_status(member, status) 운영자만, 승인·거절·승인 취소 (본인 제외)

-- v1.1 (2026-11-04) 마이그레이션 study_security_hardening_and_profile
--  · anon 테이블 권한 전부 회수, authenticated 는 SELECT 만
--  · study_is_admin / study_is_approved RPC 실행 권한 회수
--  · study_check_profile(name, org): 길이·금지 문자 검사 (study_join, study_update_profile 에서 사용)
--  · study_update_profile(name, org): 본인 이름·소속 변경 (상태·운영자 여부는 그대로)
--  · study_save: 세션 1~24, 퀴즈 1~20문항, 0 ≤ 점수 ≤ 문항 수 검사

-- 멤버 게시판(글 · 댓글 · 첨부파일)은 supabase/migrations/20261208_study_board.sql 에 있습니다.
