-- ============================================================
-- Hardening, Automation & Reports v4
-- - Instant suspension via users.is_active (0ms RLS enforcement)
-- - Server-side auto-close of expired shifts (>8h15m) via pg_cron
-- - Upgraded list_branch_shifts (date/status filters + pagination)
-- - New RPCs: get_branch_report, list_system_logs
-- ============================================================

-- 1. Instant suspension enforcement (public.users.is_active)
-- ============================================================
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION private.my_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
$$;

CREATE OR REPLACE FUNCTION private.my_branch()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.branch_id
  FROM public.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
$$;

CREATE OR REPLACE FUNCTION private.guard_users_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'authenticated' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
       OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'لا يمكن تعديل بيانات الحساب الأساسية مباشرة' USING ERRCODE = '42501';
    END IF;

    IF (OLD.role = 'admin' OR NEW.role = 'admin')
       AND NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'لا يمكن تعديل دور الأدمن' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_users ON public.users;
CREATE TRIGGER trg_audit_users
  AFTER UPDATE ON public.users
  FOR EACH ROW
  WHEN (
    OLD.role IS DISTINCT FROM NEW.role
    OR OLD.branch_id IS DISTINCT FROM NEW.branch_id
    OR OLD.name IS DISTINCT FROM NEW.name
    OR OLD.is_active IS DISTINCT FROM NEW.is_active
  )
  EXECUTE FUNCTION private.write_audit_log();

-- Tighten shifts RLS to immediately block suspended users (private.my_role() IS NULL)
DROP POLICY IF EXISTS shifts_select ON public.shifts;
CREATE POLICY shifts_select ON public.shifts
  FOR SELECT TO authenticated
  USING (
    (SELECT private.my_role()) = 'admin'
    OR ((SELECT private.my_role()) IS NOT NULL AND employee_id = (SELECT auth.uid()))
    OR (
      (SELECT private.my_role()) = 'branch_manager'
      AND branch_id = (SELECT private.my_branch())
    )
  );

DROP POLICY IF EXISTS shifts_update ON public.shifts;
CREATE POLICY shifts_update ON public.shifts
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.my_role()) = 'admin'
    OR (
      status = 'open'
      AND (SELECT private.my_role()) IS NOT NULL
      AND (
        employee_id = (SELECT auth.uid())
        OR (
          (SELECT private.my_role()) = 'branch_manager'
          AND branch_id = (SELECT private.my_branch())
        )
      )
    )
  )
  WITH CHECK (
    (SELECT private.my_role()) = 'admin'
    OR (
      status = 'closed'
      AND (SELECT private.my_role()) IS NOT NULL
      AND (
        employee_id = (SELECT auth.uid())
        OR (
          (SELECT private.my_role()) = 'branch_manager'
          AND branch_id = (SELECT private.my_branch())
        )
      )
    )
  );

-- Tighten child tables INSERT/UPDATE/DELETE policies to require active role
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'fawry',
    'drawer',
    'drawer_movements',
    'wallets',
    'instagram',
    'sim_numbers',
    'instapay_transactions',
    'shift_sims',
    'wallet_transactions'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_insert ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (
         EXISTS (
           SELECT 1 FROM public.shifts s
           WHERE s.id = %I.shift_id
             AND ((SELECT private.my_role()) = ''admin''
               OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = ''open''))
         )
       )',
      tbl, tbl, tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS %I_update ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_update ON public.%I FOR UPDATE TO authenticated
       USING (
         EXISTS (
           SELECT 1 FROM public.shifts s
           WHERE s.id = %I.shift_id
             AND ((SELECT private.my_role()) = ''admin''
               OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = ''open''))
         )
       )
       WITH CHECK (
         EXISTS (
           SELECT 1 FROM public.shifts s
           WHERE s.id = %I.shift_id
             AND ((SELECT private.my_role()) = ''admin''
               OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = ''open''))
         )
       )',
      tbl, tbl, tbl, tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS %I_delete ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_delete ON public.%I FOR DELETE TO authenticated
       USING (
         EXISTS (
           SELECT 1 FROM public.shifts s
           WHERE s.id = %I.shift_id
             AND ((SELECT private.my_role()) = ''admin''
               OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = ''open''))
         )
       )',
      tbl, tbl, tbl
    );
  END LOOP;
END;
$$;

-- transfers
DROP POLICY IF EXISTS transfers_insert ON public.transfers;
CREATE POLICY transfers_insert ON public.transfers
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.my_role()) = 'admin'
    OR (
      (SELECT private.my_role()) IS NOT NULL
      AND employee_id = (SELECT auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.shifts s
        WHERE s.id = transfers.shift_id
          AND s.employee_id = (SELECT auth.uid())
          AND s.status = 'open'
      )
    )
  );

DROP POLICY IF EXISTS transfers_update ON public.transfers;
CREATE POLICY transfers_update ON public.transfers
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.my_role()) = 'admin'
    OR (
      (SELECT private.my_role()) IS NOT NULL
      AND employee_id = (SELECT auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.shifts s
        WHERE s.id = transfers.shift_id
          AND s.employee_id = (SELECT auth.uid())
          AND s.status = 'open'
      )
    )
  )
  WITH CHECK (
    (SELECT private.my_role()) = 'admin'
    OR (
      (SELECT private.my_role()) IS NOT NULL
      AND employee_id = (SELECT auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.shifts s
        WHERE s.id = transfers.shift_id
          AND s.employee_id = (SELECT auth.uid())
          AND s.status = 'open'
      )
    )
  );

DROP POLICY IF EXISTS transfers_delete ON public.transfers;
CREATE POLICY transfers_delete ON public.transfers
  FOR DELETE TO authenticated
  USING (
    (SELECT private.my_role()) = 'admin'
    OR (
      (SELECT private.my_role()) IS NOT NULL
      AND status <> 'completed'
      AND EXISTS (
        SELECT 1 FROM public.shifts s
        WHERE s.id = transfers.shift_id
          AND s.employee_id = (SELECT auth.uid())
          AND s.status = 'open'
      )
    )
  );

-- sms_transactions
DROP POLICY IF EXISTS sms_transactions_insert ON public.sms_transactions;
CREATE POLICY sms_transactions_insert ON public.sms_transactions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.shifts s
      WHERE s.id = sms_transactions.shift_id
        AND ((SELECT private.my_role()) = 'admin'
          OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = 'open'))
    )
  );

DROP POLICY IF EXISTS sms_transactions_update ON public.sms_transactions;
CREATE POLICY sms_transactions_update ON public.sms_transactions
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.shifts s
      WHERE s.id = sms_transactions.shift_id
        AND ((SELECT private.my_role()) = 'admin'
          OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = 'open'))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.shifts s
      WHERE s.id = sms_transactions.shift_id
        AND ((SELECT private.my_role()) = 'admin'
          OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = 'open'))
    )
  );

-- wallet_balance_log
DROP POLICY IF EXISTS wallet_balance_log_insert ON public.wallet_balance_log;
CREATE POLICY wallet_balance_log_insert ON public.wallet_balance_log
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.shifts s
      WHERE s.id = wallet_balance_log.shift_id
        AND ((SELECT private.my_role()) = 'admin'
          OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = 'open'))
    )
  );

-- Update start_shift() and save_shift_snapshot() for active-user checks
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
  WHERE u.id = v_uid
    AND u.is_active = true;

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
        OR (
          (SELECT private.my_role()) IS NOT NULL
          AND s.employee_id = (SELECT auth.uid())
          AND s.status = 'open'
        )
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


-- 2. Server-side auto-close for expired shifts (pg_cron)
-- ============================================================
CREATE OR REPLACE FUNCTION private.close_expired_shifts()
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_closed integer := 0;
BEGIN
  UPDATE public.shifts
  SET status = 'closed',
      end_time = LEAST(now(), start_time + interval '490 minutes')
  WHERE status = 'open'
    AND start_time <= now() - interval '495 minutes';
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RETURN v_closed;
END;
$$;

REVOKE ALL ON FUNCTION private.close_expired_shifts() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname = 'auto-close-expired-shifts';
EXCEPTION WHEN undefined_table OR invalid_schema_name THEN
  NULL;
END;
$$;

SELECT cron.schedule(
  'auto-close-expired-shifts',
  '*/15 * * * *',
  'SELECT private.close_expired_shifts();'
);

-- Close any currently stale zombie shifts right away
SELECT private.close_expired_shifts();


-- 3. Upgraded list_branch_shifts + get_branch_report + list_system_logs
-- ============================================================
DROP FUNCTION IF EXISTS public.list_branch_shifts(uuid, integer, integer);

CREATE OR REPLACE FUNCTION public.list_branch_shifts(
  p_branch_id uuid,
  p_limit integer DEFAULT 30,
  p_offset integer DEFAULT 0,
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_status text DEFAULT NULL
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
      AND (p_date_from IS NULL OR s.date >= p_date_from)
      AND (p_date_to IS NULL OR s.date <= p_date_to)
      AND (p_status IS NULL OR s.status = p_status)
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

REVOKE ALL ON FUNCTION public.list_branch_shifts(uuid, integer, integer, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_branch_shifts(uuid, integer, integer, date, date, text) TO authenticated;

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
      COALESCE(SUM(instapay_out_total), 0) AS instapay_out_total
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
    'daily', COALESCE(dr.items, '[]'::jsonb),
    'by_branch', COALESCE(br.items, '[]'::jsonb)
  )
  FROM totals t
  CROSS JOIN daily_rows dr
  CROSS JOIN branch_rows br
$$;

REVOKE ALL ON FUNCTION public.get_branch_report(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_branch_report(uuid, date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_system_logs(
  p_limit integer DEFAULT 50,
  p_event_type text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  event_type text,
  shift_id uuid,
  sms_id uuid,
  transfer_id uuid,
  sim_number text,
  description text,
  metadata jsonb,
  created_by uuid,
  actor_name text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    l.id,
    l.event_type,
    l.shift_id,
    l.sms_id,
    l.transfer_id,
    l.sim_number,
    l.description,
    l.metadata,
    l.created_by,
    u.name AS actor_name,
    l.created_at
  FROM public.system_logs l
  LEFT JOIN public.users u ON u.id = l.created_by
  WHERE (p_event_type IS NULL OR l.event_type = p_event_type)
  ORDER BY l.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100)
$$;

REVOKE ALL ON FUNCTION public.list_system_logs(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_system_logs(integer, text) TO authenticated;
