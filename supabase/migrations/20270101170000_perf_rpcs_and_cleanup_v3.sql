-- ============================================================
-- Performance, Atomic RPCs & Security Cleanup v3
-- - Drops shadowed indexes & adds optimal composite/partial indexes
-- - Converts start_shift() to SECURITY INVOKER with advisory lock
-- - Rewrites shift_profit_summary with LEFT JOIN LATERAL
-- - Adds single-roundtrip RPCs: save_shift_snapshot, get_shift_workspace,
--   list_branch_shifts, get_shift_details, list_audit_logs
-- ============================================================

-- 1. Index optimization
-- ============================================================
DROP INDEX IF EXISTS public.idx_shifts_employee_date;      -- shadowed by shifts_employee_date_number_unique
DROP INDEX IF EXISTS public.idx_sms_shift;                 -- shadowed by idx_sms_shift_created
DROP INDEX IF EXISTS public.idx_transfers_shift;           -- shadowed by idx_transfers_shift_wallet_created
DROP INDEX IF EXISTS public.idx_transfers_pending_receive; -- superseded by idx_transfers_shift_pending

CREATE INDEX IF NOT EXISTS idx_transfers_shift_pending
  ON public.transfers (shift_id, created_at ASC)
  WHERE (status = 'pending');

DROP INDEX IF EXISTS public.idx_shifts_branch_date;
CREATE INDEX IF NOT EXISTS idx_shifts_branch_date_num
  ON public.shifts (branch_id, date DESC, shift_number DESC, created_at DESC);

DROP INDEX IF EXISTS public.idx_instapay_shift;
CREATE INDEX IF NOT EXISTS idx_instapay_shift_created
  ON public.instapay_transactions (shift_id, created_at DESC);

DROP INDEX IF EXISTS public.idx_drawer_movements_shift;
CREATE INDEX IF NOT EXISTS idx_drawer_movements_shift_created
  ON public.drawer_movements (shift_id, created_at ASC);


-- 2. Convert public.start_shift() to SECURITY INVOKER
-- ============================================================
-- Uses a per-user transaction-scoped advisory lock instead of SELECT ... FOR UPDATE
-- on public.users, so RLS works without needing SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.start_shift()
RETURNS public.shifts
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_branch_id uuid;
  v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
  v_shift public.shifts;
  v_count integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'غير مصرح' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('start_shift:' || v_uid::text, 0)
  );

  SELECT u.role, u.branch_id
  INTO v_role, v_branch_id
  FROM public.users u
  WHERE u.id = v_uid;

  IF v_role IS DISTINCT FROM 'employee' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'غير مصرح ببدء وردية' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_shift
  FROM public.shifts s
  WHERE s.employee_id = v_uid
    AND s.date = v_today
    AND s.status = 'open'
  LIMIT 1;

  IF FOUND THEN
    RETURN v_shift;
  END IF;

  SELECT count(*)::integer INTO v_count
  FROM public.shifts s
  WHERE s.employee_id = v_uid
    AND s.date = v_today;

  IF v_count >= 3 THEN
    RAISE EXCEPTION 'وصلت للحد الأقصى — ٣ ورديات في اليوم' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.shifts (employee_id, branch_id, date, start_time, status, shift_number)
  VALUES (v_uid, v_branch_id, v_today, now(), 'open', v_count + 1)
  RETURNING * INTO v_shift;

  RETURN v_shift;
END;
$$;

REVOKE ALL ON FUNCTION public.start_shift() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_shift() TO authenticated;


-- 3. Rewrite public.shift_profit_summary using LEFT JOIN LATERAL
-- ============================================================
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
  ip.out_total AS instapay_out_total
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
    COALESCE(SUM(amount) FILTER (WHERE status = 'completed'), 0) AS completed_total
  FROM public.transfers
  WHERE shift_id = s.id
) tr ON true
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(CASE WHEN type <> 'out' THEN amount ELSE 0 END), 0) AS in_total,
    COALESCE(SUM(CASE WHEN type = 'out' THEN amount ELSE 0 END), 0) AS out_total
  FROM public.instapay_transactions
  WHERE shift_id = s.id
) ip ON true;

REVOKE ALL ON public.shift_profit_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shift_profit_summary TO authenticated;
GRANT ALL ON public.shift_profit_summary TO service_role;


-- 4. High-speed single-roundtrip RPCs (all SECURITY INVOKER)
-- ============================================================

-- 4a. save_shift_snapshot: replaces 17 HTTP writes with 1 atomic no-bloat RPC
CREATE OR REPLACE FUNCTION public.save_shift_snapshot(
  p_shift_id uuid,
  p_fawry jsonb DEFAULT '[]'::jsonb,
  p_drawer jsonb DEFAULT NULL,
  p_wallets jsonb DEFAULT '[]'::jsonb,
  p_instagram jsonb DEFAULT NULL,
  p_sims jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_written integer := 0;
  v_rc integer := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.shifts s
    WHERE s.id = p_shift_id
      AND (
        (SELECT private.my_role()) = 'admin'
        OR (s.employee_id = (SELECT auth.uid()) AND s.status = 'open')
      )
  ) THEN
    RAISE EXCEPTION 'الوردية مغلقة ولا يمكن الحفظ' USING ERRCODE = '42501';
  END IF;

  IF p_fawry IS NOT NULL AND jsonb_typeof(p_fawry) = 'array' AND jsonb_array_length(p_fawry) > 0 THEN
    INSERT INTO public.fawry (shift_id, machine_name, opening, additions, collections, closing)
    SELECT
      p_shift_id,
      elem->>'machine_name',
      COALESCE(NULLIF(trim(COALESCE(elem->>'opening', '')), '')::numeric, 0),
      COALESCE(NULLIF(trim(COALESCE(elem->>'additions', '')), '')::numeric, 0),
      COALESCE(NULLIF(trim(COALESCE(elem->>'collections', '')), '')::numeric, 0),
      COALESCE(NULLIF(trim(COALESCE(elem->>'closing', '')), '')::numeric, 0)
    FROM jsonb_array_elements(p_fawry) AS elem
    ON CONFLICT (shift_id, machine_name) DO UPDATE SET
      opening = EXCLUDED.opening,
      additions = EXCLUDED.additions,
      collections = EXCLUDED.collections,
      closing = EXCLUDED.closing
    WHERE public.fawry.opening IS DISTINCT FROM EXCLUDED.opening
       OR public.fawry.additions IS DISTINCT FROM EXCLUDED.additions
       OR public.fawry.collections IS DISTINCT FROM EXCLUDED.collections
       OR public.fawry.closing IS DISTINCT FROM EXCLUDED.closing;
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    v_written := v_written + v_rc;
  END IF;

  IF p_drawer IS NOT NULL AND jsonb_typeof(p_drawer) = 'object' THEN
    INSERT INTO public.drawer (shift_id, opening, closing)
    VALUES (
      p_shift_id,
      COALESCE(NULLIF(trim(COALESCE(p_drawer->>'opening', '')), '')::numeric, 0),
      COALESCE(NULLIF(trim(COALESCE(p_drawer->>'closing', '')), '')::numeric, 0)
    )
    ON CONFLICT (shift_id) DO UPDATE SET
      opening = EXCLUDED.opening,
      closing = EXCLUDED.closing
    WHERE public.drawer.opening IS DISTINCT FROM EXCLUDED.opening
       OR public.drawer.closing IS DISTINCT FROM EXCLUDED.closing;
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    v_written := v_written + v_rc;
  END IF;

  IF p_wallets IS NOT NULL AND jsonb_typeof(p_wallets) = 'array' AND jsonb_array_length(p_wallets) > 0 THEN
    INSERT INTO public.wallets (shift_id, wallet_name, opening, closing)
    SELECT
      p_shift_id,
      elem->>'wallet_name',
      COALESCE(NULLIF(trim(COALESCE(elem->>'opening', '')), '')::numeric, 0),
      COALESCE(NULLIF(trim(COALESCE(elem->>'closing', '')), '')::numeric, 0)
    FROM jsonb_array_elements(p_wallets) AS elem
    ON CONFLICT (shift_id, wallet_name) DO UPDATE SET
      opening = EXCLUDED.opening,
      closing = EXCLUDED.closing
    WHERE public.wallets.opening IS DISTINCT FROM EXCLUDED.opening
       OR public.wallets.closing IS DISTINCT FROM EXCLUDED.closing;
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    v_written := v_written + v_rc;
  END IF;

  IF p_instagram IS NOT NULL AND jsonb_typeof(p_instagram) = 'object' THEN
    INSERT INTO public.instagram (shift_id, opening, closing)
    VALUES (
      p_shift_id,
      COALESCE(NULLIF(trim(COALESCE(p_instagram->>'opening', '')), '')::numeric, 0),
      COALESCE(NULLIF(trim(COALESCE(p_instagram->>'closing', '')), '')::numeric, 0)
    )
    ON CONFLICT (shift_id) DO UPDATE SET
      opening = EXCLUDED.opening,
      closing = EXCLUDED.closing
    WHERE public.instagram.opening IS DISTINCT FROM EXCLUDED.opening
       OR public.instagram.closing IS DISTINCT FROM EXCLUDED.closing;
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    v_written := v_written + v_rc;
  END IF;

  IF p_sims IS NOT NULL AND jsonb_typeof(p_sims) = 'array' AND jsonb_array_length(p_sims) > 0 THEN
    INSERT INTO public.sim_numbers (shift_id, slot_number, sim_number)
    SELECT
      p_shift_id,
      (elem->>'slot_number')::integer,
      COALESCE(elem->>'sim_number', '')
    FROM jsonb_array_elements(p_sims) AS elem
    ON CONFLICT (shift_id, slot_number) DO UPDATE SET
      sim_number = EXCLUDED.sim_number
    WHERE public.sim_numbers.sim_number IS DISTINCT FROM EXCLUDED.sim_number;
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    v_written := v_written + v_rc;
  END IF;

  RETURN jsonb_build_object('saved_at', now(), 'rows_written', v_written);
END;
$$;

REVOKE ALL ON FUNCTION public.save_shift_snapshot(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_shift_snapshot(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) TO authenticated;


-- 4b. get_shift_workspace: replaces 7 HTTP reads on ShiftForm load with 1 RPC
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
      ), '[]'::jsonb)
    )
  END
$$;

REVOKE ALL ON FUNCTION public.get_shift_workspace(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shift_workspace(uuid) TO authenticated;


-- 4c. list_branch_shifts: fixes PGRST201 ambiguity on shifts->users and aggregates only paged rows
CREATE OR REPLACE FUNCTION public.list_branch_shifts(
  p_branch_id uuid,
  p_limit integer DEFAULT 30,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  employee_id uuid,
  branch_id uuid,
  date date,
  start_time timestamptz,
  end_time timestamptz,
  status text,
  shift_number integer,
  created_at timestamptz,
  closed_by uuid,
  employee_name text,
  closed_by_name text,
  net_profit numeric,
  transfers_completed_count integer,
  transfers_completed_total numeric
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH paged AS (
    SELECT s.*
    FROM public.shifts s
    WHERE s.branch_id = p_branch_id
    ORDER BY s.date DESC, s.shift_number DESC, s.created_at DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT
    p.id,
    p.employee_id,
    p.branch_id,
    p.date,
    p.start_time,
    p.end_time,
    p.status,
    p.shift_number,
    p.created_at,
    p.closed_by,
    u.name AS employee_name,
    cb.name AS closed_by_name,
    COALESCE(sp.net_profit, 0) AS net_profit,
    COALESCE(sp.transfers_completed_count, 0)::integer AS transfers_completed_count,
    COALESCE(sp.transfers_completed_total, 0) AS transfers_completed_total
  FROM paged p
  LEFT JOIN public.users u ON u.id = p.employee_id
  LEFT JOIN public.users cb ON cb.id = p.closed_by
  LEFT JOIN public.shift_profit_summary sp ON sp.shift_id = p.id
  ORDER BY p.date DESC, p.shift_number DESC, p.created_at DESC
$$;

REVOKE ALL ON FUNCTION public.list_branch_shifts(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_branch_shifts(uuid, integer, integer) TO authenticated;


-- 4d. get_shift_details: replaces 8 dashboard HTTP reads with 1 RPC
CREATE OR REPLACE FUNCTION public.get_shift_details(p_shift_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_shift jsonb;
BEGIN
  SELECT
    to_jsonb(s) || jsonb_build_object(
      'employee_name', u.name,
      'closed_by_name', cb.name,
      'branch_name', b.name
    )
  INTO v_shift
  FROM public.shifts s
  JOIN public.branches b ON b.id = s.branch_id
  LEFT JOIN public.users u ON u.id = s.employee_id
  LEFT JOIN public.users cb ON cb.id = s.closed_by
  WHERE s.id = p_shift_id;

  IF v_shift IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'shift', v_shift,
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
    'wallets', COALESCE((
      SELECT jsonb_agg(to_jsonb(w) ORDER BY w.wallet_name ASC)
      FROM public.wallets w
      WHERE w.shift_id = p_shift_id
    ), '[]'::jsonb),
    'movements', COALESCE((
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at ASC)
      FROM public.drawer_movements m
      WHERE m.shift_id = p_shift_id
    ), '[]'::jsonb),
    'instagram', (
      SELECT to_jsonb(ig)
      FROM public.instagram ig
      WHERE ig.shift_id = p_shift_id
    ),
    'transfers', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(t) || jsonb_build_object('sms_body', sms.body))
        ORDER BY t.created_at DESC
      )
      FROM public.transfers t
      LEFT JOIN public.sms_transactions sms ON sms.id = t.sms_id
      WHERE t.shift_id = p_shift_id
    ), '[]'::jsonb),
    'instapay', COALESCE((
      SELECT jsonb_agg(to_jsonb(ip) ORDER BY ip.created_at DESC)
      FROM public.instapay_transactions ip
      WHERE ip.shift_id = p_shift_id
    ), '[]'::jsonb),
    'summary', (
      SELECT to_jsonb(sp)
      FROM public.shift_profit_summary sp
      WHERE sp.shift_id = p_shift_id
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_shift_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shift_details(uuid) TO authenticated;


-- 4e. list_audit_logs: admin-only audit viewer with actor_name joined
CREATE OR REPLACE FUNCTION public.list_audit_logs(p_limit integer DEFAULT 50)
RETURNS TABLE (
  id uuid,
  table_name text,
  record_id uuid,
  action text,
  actor_id uuid,
  actor_role text,
  actor_name text,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    a.id,
    a.table_name,
    a.record_id,
    a.action,
    a.actor_id,
    a.actor_role,
    u.name AS actor_name,
    a.old_data,
    a.new_data,
    a.created_at
  FROM public.audit_logs a
  LEFT JOIN public.users u ON u.id = a.actor_id
  ORDER BY a.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100)
$$;

REVOKE ALL ON FUNCTION public.list_audit_logs(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_audit_logs(integer) TO authenticated;
