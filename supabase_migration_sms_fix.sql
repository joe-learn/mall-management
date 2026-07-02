-- ============================================================
-- SMS Integration Fix — Supabase Migration
-- Run this in the Supabase SQL Editor
-- ============================================================

-- 1. Add columns to sms_transactions
-- ============================================================
ALTER TABLE sms_transactions ADD COLUMN IF NOT EXISTS category text DEFAULT 'unknown';
-- category: 'transfer_sent' | 'transfer_received' | 'balance' | 'cashback' | 'unknown'

ALTER TABLE sms_transactions ADD COLUMN IF NOT EXISTS transaction_ref text;
-- Transaction reference ID extracted from SMS body

ALTER TABLE sms_transactions ADD COLUMN IF NOT EXISTS network text;
-- 'vodafone' | 'etisalat' | 'orange' | 'we'

ALTER TABLE sms_transactions ADD COLUMN IF NOT EXISTS matched_transfer_id uuid REFERENCES transfers(id);
-- Links SMS to the transfer it confirmed

ALTER TABLE sms_transactions ADD COLUMN IF NOT EXISTS sim_number text;
-- The actual SIM number this SMS belongs to


-- 2. Add columns to transfers
-- ============================================================
ALTER TABLE transfers ADD COLUMN IF NOT EXISTS status text DEFAULT 'pending';
-- 'pending' | 'completed' | 'ambiguous' | 'failed'

ALTER TABLE transfers ADD COLUMN IF NOT EXISTS sms_id uuid;
-- Links transfer to the confirming SMS (no FK to avoid circular dependency issues)

ALTER TABLE transfers ADD COLUMN IF NOT EXISTS completed_at timestamptz;
-- When the transfer was confirmed


-- 3. Create wallet_balance_log
-- ============================================================
-- Tracks every wallet balance change with full audit trail.
-- Uses sim_number (text) as identifier since sim_cards global table
-- does not exist yet. sim_number is the unique identity of a SIM.
CREATE TABLE IF NOT EXISTS wallet_balance_log (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  shift_id uuid REFERENCES shifts(id),
  sim_number text NOT NULL,
  change_type text NOT NULL,
  -- 'transfer_sent' | 'transfer_received' | 'balance_set' | 'cashback'
  amount numeric NOT NULL,
  balance_before numeric,
  balance_after numeric,
  source_sms_id uuid REFERENCES sms_transactions(id),
  source_transfer_id uuid REFERENCES transfers(id),
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wallet_balance_log_shift
  ON wallet_balance_log(shift_id);
CREATE INDEX IF NOT EXISTS idx_wallet_balance_log_sim
  ON wallet_balance_log(sim_number);


-- 4. Create system_logs (audit table)
-- ============================================================
-- Tracks all SMS processing events for debugging and financial auditing.
CREATE TABLE IF NOT EXISTS system_logs (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  event_type text NOT NULL,
  -- 'sms_received' | 'sms_classified' | 'transfer_matched' |
  -- 'transfer_ambiguous' | 'balance_updated' | 'cashback_logged' |
  -- 'orphan_sms' | 'error'
  sms_id uuid REFERENCES sms_transactions(id),
  transfer_id uuid REFERENCES transfers(id),
  sim_number text,
  description text,
  metadata jsonb,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_system_logs_event
  ON system_logs(event_type);
CREATE INDEX IF NOT EXISTS idx_system_logs_created
  ON system_logs(created_at DESC);


-- 5. Set existing transfers to 'completed' (backward compat)
-- ============================================================
-- All existing transfers were manually confirmed, so mark them completed.
UPDATE transfers SET status = 'completed' WHERE status IS NULL OR status = 'pending';
