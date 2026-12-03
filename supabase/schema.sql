-- WHEEL: Driver Drowsiness Monitoring Platform
-- Schema for Supabase/Postgres
-- Apply with: psql -h localhost -U postgres -f supabase/schema.sql

-- Enable UUID extension
create extension if not exists "pgcrypto";

-- ============================================================
-- sessions
-- ============================================================
create table if not exists sessions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users not null default auth.uid(),
  driver_name text,
  vehicle     text,
  notes       text,
  tags        text[] default '{}',
  started_at  timestamptz default now(),
  ended_at    timestamptz,
  meta        jsonb default '{}'::jsonb  -- firmware version, sample rates, calibration snapshot
);

-- ============================================================
-- raw_chunks  (one row per ~1 s batch, NOT per sample)
-- ============================================================
create table if not exists raw_chunks (
  id          bigserial primary key,
  session_id  uuid references sessions on delete cascade,
  kind        text check (kind in ('phys', 'fsr')),
  ts_start_us bigint,
  ts_end_us   bigint,
  payload     jsonb   -- the batched packets as received (un-modified raw data)
);

-- ============================================================
-- events  (manual markers, SCR peaks, hands-off, model calls, etc.)
-- ============================================================
create table if not exists events (
  id          bigserial primary key,
  session_id  uuid references sessions on delete cascade,
  ts_us       bigint,
  type        text,  -- 'drowsy_self' | 'yawn' | 'micro_sleep' | 'note' | 'hands_off' | 'scr_peak' | 'hrv_drop' | 'model_call' | 'kss'
  value       jsonb  -- arbitrary event-specific payload
);

-- ============================================================
-- feature_windows  (pre-computed HRV / GSR / grip statistics)
-- ============================================================
create table if not exists feature_windows (
  id            bigserial primary key,
  session_id    uuid references sessions on delete cascade,
  t_start_us    bigint,
  window_s      int,
  hr            real,
  rmssd         real,
  sdnn          real,
  pnn50         real,
  scl           real,     -- tonic skin conductance level, µS
  scr_count     int,      -- number of SCR peaks in window
  skin_temp     real,     -- °C
  grip_mean     real,     -- N
  grip_asym     real,     -- L/R asymmetry ratio
  fatigue_index real      -- 0–100, heuristic
);

-- ============================================================
-- model_calls
-- ============================================================
create table if not exists model_calls (
  id          bigserial primary key,
  session_id  uuid references sessions on delete cascade,
  created_at  timestamptz default now(),
  request     jsonb,
  response    jsonb,
  latency_ms  int
);

-- ============================================================
-- Row-Level Security
-- ============================================================
alter table sessions        enable row level security;
alter table raw_chunks      enable row level security;
alter table events          enable row level security;
alter table feature_windows enable row level security;
alter table model_calls     enable row level security;

-- sessions: users can only see/modify their own sessions
create policy "own sessions" on sessions
  for all using (user_id = auth.uid());

-- raw_chunks: access via session ownership
create policy "own chunks" on raw_chunks
  for all using (
    session_id in (select id from sessions where user_id = auth.uid())
  );

create policy "own events" on events
  for all using (
    session_id in (select id from sessions where user_id = auth.uid())
  );

create policy "own features" on feature_windows
  for all using (
    session_id in (select id from sessions where user_id = auth.uid())
  );

create policy "own model_calls" on model_calls
  for all using (
    session_id in (select id from sessions where user_id = auth.uid())
  );

-- ============================================================
-- Indexes for query performance
-- ============================================================
create index if not exists raw_chunks_session_kind on raw_chunks (session_id, kind);
create index if not exists events_session_ts on events (session_id, ts_us);
create index if not exists feature_windows_session_t on feature_windows (session_id, t_start_us);
create index if not exists model_calls_session on model_calls (session_id, created_at);
