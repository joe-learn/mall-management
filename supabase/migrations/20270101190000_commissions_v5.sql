-- ============================================================
-- Migration v5: Flexible Send/Receive Commissions & Shortage Fix
-- ============================================================

-- 1. Per-branch commission settings (default to 0 until configured by admin)
ALTER TABLE public.branches
  ADD COLUMN IF NOT EXISTS send_commission_type text NOT NULL DEFAULT 'percent',
  ADD COLUMN IF NOT EXISTS send_commission_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS send_commission_min numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS receive_commission_type text NOT NULL DEFAULT 'percent',
  ADD COLUMN IF NOT EXISTS receive_commission_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS receive_commission_min numeric NOT NULL DEFAULT 0;

ALTER TABLE public.branches
  DROP CONSTRAINT IF EXISTS branches_send_commission_type_check,
  DROP CONSTRAINT IF EXISTS branches_send_commission_value_nonneg,
  DROP CONSTRAINT IF EXISTS branches_send_commission_min_nonneg,
  DROP CONSTRAINT IF EXISTS branches_receive_commission_type_check,
  DROP CONSTRAINT IF EXISTS branches_receive_commission_value_nonneg,
  DROP CONSTRAINT IF EXISTS branches_receive_commission_min_nonneg,
  ADD CONSTRAINT branches_send_commission_type_check CHECK (send_commission_type IN ('percent', 'fixed')),
  ADD CONSTRAINT branches_send_commission_value_nonneg CHECK (send_commission_value >= 0),
  ADD CONSTRAINT branches_send_commission_min_nonneg CHECK (send_commission_min >= 0),
  ADD CONSTRAINT branches_receive_commission_type_check CHECK (receive_commission_type IN ('percent', 'fixed')),
  ADD CONSTRAINT branches_receive_commission_value_nonneg CHECK (receive_commission_value >= 0),
  ADD CONSTRAINT branches_receive_commission_min_nonneg CHECK (receive_commission_min >= 0);


-- 2. Commission column on public.transfers
ALTER TABLE public.transfers
  ADD COLUMN IF NOT EXISTS commission numeric NOT NULL DEFAULT 0;

ALTER TABLE public.transfers
  DROP CONSTRAINT IF EXISTS transfers_commission_nonneg,
  ADD CONSTRAINT transfers_commission_nonneg CHECK (commission >= 0);


-- 3. Update guard_transfers_mutation (keep SECURITY INVOKER + SET search_path = '')
-- Allow employee to set/edit ONLY commission on a completed transfer while shift is open (enforced by RLS).
CREATE OR REPLACE FUNCTION private.guard_transfers_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_shift_employee_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT private.is_privileged() THEN
      SELECT s.employee_id INTO v_shift_employee_id
      FROM public.shifts s
      WHERE s.id = NEW.shift_id;
      IF v_shift_employee_id IS NOT NULL AND NEW.employee_id IS DISTINCT FROM v_shift_employee_id THEN
        RAISE EXCEPTION 'employee_id mismatch' USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.status = 'completed' AND NEW.completed_at IS NULL THEN
      NEW.completed_at := now();
    ELSIF NEW.status <> 'completed' THEN
      NEW.completed_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.status = 'completed' AND NEW.completed_at IS NULL THEN
      NEW.completed_at := now();
    ELSIF NEW.status <> 'completed' THEN
      NEW.completed_at := NULL;
    END IF;

    IF NOT private.is_privileged() THEN
      IF OLD.status = 'completed' THEN
        IF NEW.shift_id IS DISTINCT FROM OLD.shift_id
           OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
           OR NEW.wallet_index IS DISTINCT FROM OLD.wallet_index
           OR NEW.from_number IS DISTINCT FROM OLD.from_number
           OR NEW.to_number IS DISTINCT FROM OLD.to_number
           OR NEW.amount IS DISTINCT FROM OLD.amount
           OR NEW.network IS DISTINCT FROM OLD.network
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.is_receive IS DISTINCT FROM OLD.is_receive
           OR NEW.sms_id IS DISTINCT FROM OLD.sms_id
           OR NEW.service_fee IS DISTINCT FROM OLD.service_fee
           OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
           OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'لا يمكن تعديل تحويل مكتمل' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.shift_id IS DISTINCT FROM OLD.shift_id
         OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
         OR NEW.wallet_index IS DISTINCT FROM OLD.wallet_index
         OR NEW.from_number IS DISTINCT FROM OLD.from_number
         OR NEW.to_number IS DISTINCT FROM OLD.to_number
         OR NEW.amount IS DISTINCT FROM OLD.amount
         OR NEW.is_receive IS DISTINCT FROM OLD.is_receive
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'لا يمكن تعديل بيانات التحويل الأساسية' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'completed' AND NOT private.is_privileged() THEN
      RAISE EXCEPTION 'لا يمكن حذف تحويل مكتمل' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_transfers_mutation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.guard_transfers_mutation() TO authenticated, service_role;


-- 4. Update public.shift_profit_summary (preserve existing 12 columns, append 3 commission/fee columns)
CREATE OR REPLACE VIEW public.shift_profit_summary
WITH (security_invoker = true) AS
SELECT
  s.id AS shift_id,
  s.branch_id,
  s.employee_id,
  s.date,
  s.status,
  (
    f.opening + f.additions
    + COALESCE(d.opening, 0)
    + w.opening
    + COALESCE(ig.opening, 0)
    + dm.in_total
  ) AS total_in,
  (
    f.closing + f.collections
    + COALESCE(d.closing, 0)
    + w.closing
    + COALESCE(ig.closing, 0)
    + dm.out_total
  ) AS total_out,
  (
    (
      f.closing + f.collections
      + COALESCE(d.closing, 0)
      + w.closing
      + COALESCE(ig.closing, 0)
      + dm.out_total
    )
    -
    (
      f.opening + f.additions
      + COALESCE(d.opening, 0)
      + w.opening
      + COALESCE(ig.opening, 0)
      + dm.in_total
    )
  ) AS net_profit,
  tr.completed_count AS transfers_completed_count,
  tr.completed_total AS transfers_completed_total,
  ip.in_total AS instapay_in_total,
  ip.out_total AS instapay_out_total,
  tr.completed_commission_total AS transfers_commission_total,
  tr.completed_service_fee_total AS transfers_service_fee_total,
  ip.commission_total AS instapay_commission_total
FROM public.shifts s
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(opening), 0) AS opening,
    COALESCE(SUM(additions), 0) AS additions,
    COALESCE(SUM(collections), 0) AS collections,
    COALESCE(SUM(closing), 0) AS closing
  FROM public.fawry
  WHERE shift_id = s.id
) f ON true
LEFT JOIN public.drawer d ON d.shift_id = s.id
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(opening), 0) AS opening,
    COALESCE(SUM(closing), 0) AS closing
  FROM public.wallets
  WHERE shift_id = s.id
) w ON true
LEFT JOIN public.instagram ig ON ig.shift_id = s.id
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(CASE WHEN type = 'in' THEN amount ELSE 0 END), 0) AS in_total,
    COALESCE(SUM(CASE WHEN type = 'out' THEN amount ELSE 0 END), 0) AS out_total
  FROM public.drawer_movements
  WHERE shift_id = s.id
) dm ON true
LEFT JOIN LATERAL (
  SELECT
    COUNT(*) FILTER (WHERE status = 'completed')::integer AS completed_count,
    COALESCE(SUM(amount) FILTER (WHERE status = 'completed'), 0) AS completed_total,
    COALESCE(SUM(commission) FILTER (WHERE status = 'completed'), 0) AS completed_commission_total,
    COALESCE(SUM(service_fee) FILTER (WHERE status = 'completed'), 0) AS completed_service_fee_total
  FROM public.transfers
  WHERE shift_id = s.id
) tr ON true
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(CASE WHEN type <> 'out' THEN amount ELSE 0 END), 0) AS in_total,
    COALESCE(SUM(CASE WHEN type = 'out' THEN amount ELSE 0 END), 0) AS out_total,
    COALESCE(SUM(commission), 0) AS commission_total
  FROM public.instapay_transactions
  WHERE shift_id = s.id
) ip ON true;

REVOKE ALL ON public.shift_profit_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shift_profit_summary TO authenticated;
GRANT ALL ON public.shift_profit_summary TO service_role;


-- 5. Update public.get_shift_workspace to include branch_commission
CREATE OR REPLACE FUNCTION public.get_shift_workspace(p_shift_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.shifts s WHERE s.id = p_shift_id) THEN NULL
    ELSE jsonb_build_object(
      'fawry', COALESCE((
        SELECT jsonb_agg(
          to_jsonb(f)
          ORDER BY array_position(ARRAY['فوري رئيسي', 'فوري هواء', 'كاش اوت', 'ممكن 1', 'ممكن 2'], f.machine_name), f.machine_name
        )
        FROM public.fawry f
        WHERE f.shift_id = p_shift_id
      ), '[]'::jsonb),
      'drawer', (
        SELECT to_jsonb(d)
        FROM public.drawer d
        WHERE d.shift_id = p_shift_id
      ),
      'movements', COALESCE((
        SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at ASC)
        FROM public.drawer_movements m
        WHERE m.shift_id = p_shift_id
      ), '[]'::jsonb),
      'wallets', COALESCE((
        SELECT jsonb_agg(to_jsonb(w) ORDER BY w.wallet_name ASC)
        FROM public.wallets w
        WHERE w.shift_id = p_shift_id
      ), '[]'::jsonb),
      'instagram', (
        SELECT to_jsonb(ig)
        FROM public.instagram ig
        WHERE ig.shift_id = p_shift_id
      ),
      'sims', COALESCE((
        SELECT jsonb_agg(to_jsonb(sn) ORDER BY sn.slot_number ASC)
        FROM public.sim_numbers sn
        WHERE sn.shift_id = p_shift_id
      ), '[]'::jsonb),
      'instapay', COALESCE((
        SELECT jsonb_agg(to_jsonb(ip) ORDER BY ip.created_at DESC)
        FROM public.instapay_transactions ip
        WHERE ip.shift_id = p_shift_id
      ), '[]'::jsonb),
      'branch_commission', (
        SELECT jsonb_build_object(
          'send_commission_type', b.send_commission_type,
          'send_commission_value', b.send_commission_value,
          'send_commission_min', b.send_commission_min,
          'receive_commission_type', b.receive_commission_type,
          'receive_commission_value', b.receive_commission_value,
          'receive_commission_min', b.receive_commission_min
        )
        FROM public.shifts s
        JOIN public.branches b ON b.id = s.branch_id
        WHERE s.id = p_shift_id
      )
    )
  END
$$;

REVOKE ALL ON FUNCTION public.get_shift_workspace(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shift_workspace(uuid) TO authenticated;


-- 6. Update public.get_branch_report to include commission & service_fee totals
CREATE OR REPLACE FUNCTION public.get_branch_report(
  p_branch_id uuid DEFAULT NULL,
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH filtered AS (
    SELECT
      sp.*,
      b.name AS branch_name
    FROM public.shift_profit_summary sp
    JOIN public.branches b ON b.id = sp.branch_id
    WHERE (p_branch_id IS NULL OR sp.branch_id = p_branch_id)
      AND (p_date_from IS NULL OR sp.date >= p_date_from)
      AND (p_date_to IS NULL OR sp.date <= p_date_to)
  ),
  totals AS (
    SELECT
      COUNT(*)::integer AS total_shifts,
      COUNT(*) FILTER (WHERE status = 'open')::integer AS open_shifts,
      COUNT(*) FILTER (WHERE status = 'closed')::integer AS closed_shifts,
      COALESCE(SUM(total_in), 0) AS total_in,
      COALESCE(SUM(total_out), 0) AS total_out,
      COALESCE(SUM(net_profit), 0) AS total_profit,
      COALESCE(SUM(transfers_completed_count), 0)::integer AS transfers_completed_count,
      COALESCE(SUM(transfers_completed_total), 0) AS transfers_completed_total,
      COALESCE(SUM(instapay_in_total), 0) AS instapay_in_total,
      COALESCE(SUM(instapay_out_total), 0) AS instapay_out_total,
      COALESCE(SUM(transfers_commission_total), 0) AS transfers_commission_total,
      COALESCE(SUM(transfers_service_fee_total), 0) AS transfers_service_fee_total,
      COALESCE(SUM(instapay_commission_total), 0) AS instapay_commission_total
    FROM filtered
  ),
  daily_rows AS (
    SELECT jsonb_agg(
      jsonb_build_object(
        'date', d.date,
        'shifts_count', d.shifts_count,
        'total_profit', d.total_profit,
        'transfers_completed_total', d.transfers_completed_total
      )
      ORDER BY d.date DESC
    ) AS items
    FROM (
      SELECT
        date,
        COUNT(*)::integer AS shifts_count,
        COALESCE(SUM(net_profit), 0) AS total_profit,
        COALESCE(SUM(transfers_completed_total), 0) AS transfers_completed_total
      FROM filtered
      GROUP BY date
      ORDER BY date DESC
      LIMIT 31
    ) d
  ),
  branch_rows AS (
    SELECT jsonb_agg(
      jsonb_build_object(
        'branch_id', br.branch_id,
        'branch_name', br.branch_name,
        'shifts_count', br.shifts_count,
        'open_shifts', br.open_shifts,
        'total_profit', br.total_profit,
        'transfers_completed_total', br.transfers_completed_total
      )
      ORDER BY br.total_profit DESC, br.branch_name ASC
    ) AS items
    FROM (
      SELECT
        branch_id,
        branch_name,
        COUNT(*)::integer AS shifts_count,
        COUNT(*) FILTER (WHERE status = 'open')::integer AS open_shifts,
        COALESCE(SUM(net_profit), 0) AS total_profit,
        COALESCE(SUM(transfers_completed_total), 0) AS transfers_completed_total
      FROM filtered
      GROUP BY branch_id, branch_name
    ) br
  )
  SELECT jsonb_build_object(
    'total_shifts', t.total_shifts,
    'open_shifts', t.open_shifts,
    'closed_shifts', t.closed_shifts,
    'total_in', t.total_in,
    'total_out', t.total_out,
    'total_profit', t.total_profit,
    'transfers_completed_count', t.transfers_completed_count,
    'transfers_completed_total', t.transfers_completed_total,
    'instapay_in_total', t.instapay_in_total,
    'instapay_out_total', t.instapay_out_total,
    'transfers_commission_total', t.transfers_commission_total,
    'transfers_service_fee_total', t.transfers_service_fee_total,
    'instapay_commission_total', t.instapay_commission_total,
    'daily', COALESCE(dr.items, '[]'::jsonb),
    'by_branch', COALESCE(br.items, '[]'::jsonb)
  )
  FROM totals t
  CROSS JOIN daily_rows dr
  CROSS JOIN branch_rows br
$$;

REVOKE ALL ON FUNCTION public.get_branch_report(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_branch_report(uuid, date, date) TO authenticated;
