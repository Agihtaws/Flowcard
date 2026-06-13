-- ═══════════════════════════════════════════════════════════
-- FlowCard — Supabase Schema
-- Run this in your Supabase SQL Editor before starting Phase 2
-- ═══════════════════════════════════════════════════════════

-- ── Cards ──
create table if not exists cards (
  id               bigint primary key,          -- matches contract cardId
  issuer           text   not null,             -- issuer EOA address
  holder           text   not null unique,      -- holder EOA address (one card per holder)
  name             text   not null,
  monthly_amount   numeric(20, 6) not null,     -- USDC amount (human readable, 6 dec)
  current_balance  numeric(20, 6) not null default 0,
  total_spent_ever numeric(20, 6) not null default 0,
  status           text   not null default 'ACTIVE'
                   check (status in ('ACTIVE', 'PAUSED', 'REVOKED')),
  next_top_up_at   timestamptz,
  last_top_up_at   timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- delegation info (set at card creation, used by cron)
  delegation_hash  text,
  issuer_email     text         -- optional — for email notifications
);

create index if not exists cards_issuer_idx on cards(issuer);
create index if not exists cards_holder_idx on cards(holder);
create index if not exists cards_status_idx on cards(status);
create index if not exists cards_next_topup_idx on cards(next_top_up_at);

-- ── Transactions ──
create table if not exists transactions (
  id          bigint primary key,               -- matches contract txId
  card_id     bigint not null references cards(id) on delete cascade,
  from_addr   text   not null,
  to_addr     text   not null,
  amount      numeric(20, 6) not null,
  note        text   not null default '',
  tx_type     text   not null check (tx_type in ('SPEND', 'TOPUP')),
  tx_hash     text,                             -- onchain transaction hash
  etherscan   text,                             -- direct link
  timestamp   timestamptz not null default now()
);

create index if not exists transactions_card_id_idx  on transactions(card_id);
create index if not exists transactions_from_idx     on transactions(from_addr);
create index if not exists transactions_to_idx       on transactions(to_addr);
create index if not exists transactions_type_idx     on transactions(tx_type);
create index if not exists transactions_timestamp_idx on transactions(timestamp desc);

-- ── Notifications ──
create table if not exists notifications (
  id                bigserial primary key,
  recipient_address text    not null,           -- who sees this notification
  type              text    not null,
  -- TOPUP_RECEIVED | BALANCE_LOW_80 | BALANCE_LOW_90 | CARD_REVOKED
  -- REPORT_READY | CARD_CREATED | CARD_PAUSED | CARD_RESUMED
  message           text    not null,
  card_id           bigint  references cards(id) on delete cascade,
  tx_id             bigint,
  read              boolean not null default false,
  created_at        timestamptz not null default now()
);

create index if not exists notifications_recipient_idx on notifications(recipient_address);
create index if not exists notifications_read_idx      on notifications(recipient_address, read);
create index if not exists notifications_created_idx   on notifications(created_at desc);

-- ── Agent Activity Feed ──
create table if not exists agent_activity (
  id          bigserial primary key,
  card_id     bigint  references cards(id) on delete cascade,
  agent_name  text    not null,                 -- 'Orchestrator' | 'Specialist'
  action      text    not null,
  status      text    not null check (status in ('RUNNING', 'SUCCESS', 'FAILED', 'SKIPPED')),
  detail      text,                             -- human-readable detail
  tx_hash     text,
  created_at  timestamptz not null default now()
);

create index if not exists agent_activity_card_idx    on agent_activity(card_id);
create index if not exists agent_activity_created_idx on agent_activity(created_at desc);

-- ── Monthly Reports ──
create table if not exists monthly_reports (
  id              bigserial primary key,
  card_id         bigint  not null references cards(id) on delete cascade,
  interval_start  timestamptz not null,
  interval_end    timestamptz not null,
  total_spent     numeric(20, 6) not null default 0,
  total_budget    numeric(20, 6) not null,
  tx_count        integer not null default 0,
  report_text     text    not null,             -- Mistral generated summary
  created_at      timestamptz not null default now()
);

create index if not exists reports_card_idx    on monthly_reports(card_id);
create index if not exists reports_created_idx on monthly_reports(created_at desc);

-- ── updated_at trigger for cards ──
create or replace function update_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists cards_updated_at on cards;
create trigger cards_updated_at
  before update on cards
  for each row execute function update_updated_at();

-- ── Enable Realtime on key tables ──
-- Run these in Supabase Dashboard → Database → Replication
-- or uncomment if your Supabase project supports it via SQL:
-- alter publication supabase_realtime add table notifications;
-- alter publication supabase_realtime add table cards;
-- alter publication supabase_realtime add table agent_activity;

-- ── Done ──
-- After running this, test with:
-- select count(*) from cards;        -- should return 0
-- select count(*) from transactions; -- should return 0