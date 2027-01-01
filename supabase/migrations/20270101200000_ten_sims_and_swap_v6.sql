-- ============================================================
-- Migration v6: Support 10 SIMs/Wallets + Physical Dual-SIM Swap
-- ============================================================

-- 1. Expand slot/wallet bounds from 5 -> 10 & add physical_slot on sim_numbers
ALTER TABLE public.sim_numbers
  ADD COLUMN IF NOT EXISTS physical_slot integer DEFAULT NULL;

ALTER TABLE public.sim_numbers
  DROP CONSTRAINT IF EXISTS sim_numbers_slot_number_check,
  DROP CONSTRAINT IF EXISTS sim_numbers_physical_slot_check,
  ADD CONSTRAINT sim_numbers_slot_number_check CHECK (slot_number BETWEEN 1 AND 10),
  ADD CONSTRAINT sim_numbers_physical_slot_check CHECK (physical_slot IS NULL OR physical_slot IN (0, 1));

ALTER TABLE public.transfers
  DROP CONSTRAINT IF EXISTS transfers_wallet_index_check,
  ADD CONSTRAINT transfers_wallet_index_check CHECK (wallet_index BETWEEN 0 AND 9);

ALTER TABLE public.sms_transactions
  DROP CONSTRAINT IF EXISTS sms_wallet_index_check,
  ADD CONSTRAINT sms_wallet_index_check CHECK (wallet_index IS NULL OR wallet_index BETWEEN 0 AND 9);


-- 2. Update save_shift_snapshot to persist physical_slot (same 6-arg signature, SECURITY INVOKER)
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
        OR ((SELECT private.my_role()) IS NOT NULL AND s.employee_id = (SELECT auth.uid()) AND s.status = 'open')
      )
  ) THEN
    RAISE EXCEPTION 'غير مصرح بحفظ هذه الوردية أو الوردية مغلقة' USING ERRCODE = '42501';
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
    INSERT INTO public.sim_numbers (shift_id, slot_number, sim_number, physical_slot)
    SELECT
      p_shift_id,
      (elem->>'slot_number')::integer,
      COALESCE(elem->>'sim_number', ''),
      NULLIF(trim(COALESCE(elem->>'physical_slot', '')), '')::integer
    FROM jsonb_array_elements(p_sims) AS elem
    ON CONFLICT (shift_id, slot_number) DO UPDATE SET
      sim_number = EXCLUDED.sim_number,
      physical_slot = EXCLUDED.physical_slot
    WHERE public.sim_numbers.sim_number IS DISTINCT FROM EXCLUDED.sim_number
       OR public.sim_numbers.physical_slot IS DISTINCT FROM EXCLUDED.physical_slot;
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    v_written := v_written + v_rc;
  END IF;

  RETURN jsonb_build_object('saved_at', now(), 'rows_written', v_written);
END;
$$;

REVOKE ALL ON FUNCTION public.save_shift_snapshot(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_shift_snapshot(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) TO authenticated;


-- 3. Natural numeric ordering for wallets (محفظة 1 .. محفظة 10) in workspace & details RPCs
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
        SELECT jsonb_agg(
          to_jsonb(w)
          ORDER BY COALESCE(NULLIF(regexp_replace(w.wallet_name, '[^0-9]', '', 'g'), '')::integer, 999), w.wallet_name ASC
        )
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
      SELECT jsonb_agg(
        to_jsonb(w)
        ORDER BY COALESCE(NULLIF(regexp_replace(w.wallet_name, '[^0-9]', '', 'g'), '')::integer, 999), w.wallet_name ASC
      )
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
