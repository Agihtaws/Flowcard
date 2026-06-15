drop table if exists reports        cascade;
drop table if exists notifications  cascade;
drop table if exists agent_activity cascade;
drop table if exists transactions   cascade;
drop table if exists cards          cascade;

create table cards (
  id                    bigint primary key,
  issuer                text not null,           -- issuer SMART ACCOUNT (lowercase)
  holder                text not null,           -- holder SMART ACCOUNT (lowercase)
  issuer_eoa            text,                    -- issuer EOA (lowercase) — frontend lookup
  holder_eoa            text,                    -- holder EOA (lowercase) — frontend lookup
  name                  text not null,
  monthly_amount        numeric not null default 0,
  current_balance       numeric not null default 0,
  total_spent_ever      numeric not null default 0,
  status                text not null default 'ACTIVE',   -- ACTIVE | PAUSED | REVOKED
  next_top_up_at        timestamptz,
  last_top_up_at        timestamptz,
  delegation_hash       text,
  delegation_serialized text,                    -- cron reads this every top-up cycle
  issuer_email          text,
  created_at            timestamptz default now(),
  updated_at            timestamptz default now()
);

create index idx_cards_status_due  on cards (status, next_top_up_at);  -- cron query
create index idx_cards_issuer      on cards (issuer);
create index idx_cards_issuer_eoa  on cards (issuer_eoa);
create index idx_cards_holder      on cards (holder);
create index idx_cards_holder_eoa  on cards (holder_eoa);


create table transactions (
  id         bigint primary key,
  card_id    bigint not null references cards(id) on delete cascade,
  from_addr  text,
  to_addr    text,
  amount     numeric not null default 0,
  note       text default '',
  tx_type    text not null default 'SPEND',      -- SPEND | TOPUP
  tx_hash    text,
  etherscan  text,
  timestamp  timestamptz default now(),
  created_at timestamptz default now()
);

create index idx_tx_card_time on transactions (card_id, timestamp desc);
create index idx_tx_type      on transactions (card_id, tx_type);


create table notifications (
  id                bigint generated always as identity primary key,
  recipient_address text not null,               -- lowercase wallet address
  type              text not null,               -- TOPUP_RECEIVED, BALANCE_LOW_80, REPORT_READY, ...
  message           text not null,
  card_id           bigint references cards(id) on delete set null,
  tx_id             bigint,
  read              boolean not null default false,
  created_at        timestamptz default now()
);

create index idx_notif_recipient on notifications (recipient_address, read, created_at desc);
create index idx_notif_card_type on notifications (card_id, type, created_at desc);  -- dedup query


create table agent_activity (
  id         bigint generated always as identity primary key,
  card_id    bigint references cards(id) on delete set null,
  agent_name text not null,                      -- Orchestrator | Specialist | EventListener
  action     text not null,                      -- TOP_UP_CHECK, PRICE_FEED_CALL, ...
  status     text not null,                      -- RUNNING | SUCCESS | FAILED | SKIPPED
  detail     text,
  tx_hash    text,
  created_at timestamptz default now()
);

create index idx_activity_card   on agent_activity (card_id, created_at desc);
create index idx_activity_action on agent_activity (agent_name, action, created_at desc); -- last-block lookup


create table reports (
  id           bigint generated always as identity primary key,
  card_id      bigint references cards(id) on delete set null,
  period_start timestamptz,
  period_end   timestamptz,
  summary      text,
  categories   jsonb default '{}'::jsonb,
  stats        jsonb default '{}'::jsonb,
  created_at   timestamptz default now()
);

create index idx_reports_card on reports (card_id, created_at desc);


alter publication supabase_realtime add table cards;
alter publication supabase_realtime add table transactions;
alter publication supabase_realtime add table notifications;
alter publication supabase_realtime add table agent_activity;
alter publication supabase_realtime add table reports;


alter table cards          enable row level security;
alter table transactions   enable row level security;
alter table notifications  enable row level security;
alter table agent_activity enable row level security;
alter table reports        enable row level security;

create policy "anon read cards"          on cards          for select using (true);
create policy "anon read transactions"   on transactions   for select using (true);
create policy "anon read notifications"  on notifications  for select using (true);
create policy "anon read agent_activity" on agent_activity for select using (true);
create policy "anon read reports"        on reports        for select using (true);

-- Allow the frontend (anon key) to mark notifications as read:
create policy "anon mark notifications read"
  on notifications for update
  using (true)
  with check (true);
