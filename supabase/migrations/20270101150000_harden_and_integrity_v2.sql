-- ============================================================
-- Harden & Integrity v2
-- Closed-shift locks, immutability/ownership guards, audit logs,
-- strict financial constraints, atomic RPCs, and profit summary view.
-- ============================================================

-- 1. Private helper functions
-- ============================================================
-- CRITICAL: is_privileged() MUST be SECURITY INVOKER so current_user
-- reflects the actual caller (authenticated / service_role / postgres)
-- instead of being overridden to the function owner.
CREATE OR REPLACE FUNCTION private.is_privileged()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    current_user IN ('postgres', 'supabase_admin', 'service_role')
    OR (current_user = 'authenticated' AND (SELECT private.my_role()) = 'admin')
$$;

REVOKE ALL ON FUNCTION private.is_privileged() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_privileged() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.set_updated_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.set_updated_at() TO authenticated, service_role;


-- 2. Schema additions (updated_at, closed_by, system_logs context, audit_logs)
-- ============================================================
ALTER TABLE public.branches              ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.users                 ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.shifts                ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.fawry                 ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.drawer                ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.drawer_movements      ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.wallets               ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.instagram             ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.transfers             ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.instapay_transactions ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.shifts
  ADD COLUMN IF NOT EXISTS closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_shifts_closed_by ON public.shifts(closed_by);

ALTER TABLE public.system_logs
  ADD COLUMN IF NOT EXISTS created_by uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS shift_id uuid REFERENCES public.shifts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_system_logs_created_by ON public.system_logs(created_by);
CREATE INDEX IF NOT EXISTS idx_system_logs_shift ON public.system_logs(shift_id);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name text NOT NULL,
  record_id uuid,
  action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  actor_id uuid,
  actor_role text,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_record ON public.audit_logs(table_name, record_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.audit_logs(actor_id);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;

DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
CREATE POLICY audit_logs_admin_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING ((SELECT private.my_role()) = 'admin');


-- 3. Data integrity constraints & indexes
-- ============================================================
-- branches
ALTER TABLE public.branches
  DROP CONSTRAINT IF EXISTS branches_name_nonempty,
  ADD CONSTRAINT branches_name_nonempty CHECK (char_length(trim(name)) > 0);
CREATE UNIQUE INDEX IF NOT EXISTS branches_name_lower_unique
  ON public.branches (lower(trim(name)));

-- users
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_name_nonempty,
  DROP CONSTRAINT IF EXISTS users_email_normalized,
  DROP CONSTRAINT IF EXISTS users_staff_branch_required,
  ADD CONSTRAINT users_name_nonempty CHECK (char_length(trim(name)) > 0),
  ADD CONSTRAINT users_email_normalized CHECK (email = lower(trim(email))),
  ADD CONSTRAINT users_staff_branch_required CHECK (role = 'admin' OR branch_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique
  ON public.users (lower(email));

-- shifts
ALTER TABLE public.shifts
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN shift_number SET NOT NULL,
  ALTER COLUMN start_time SET NOT NULL,
  ALTER COLUMN created_at SET NOT NULL,
  DROP CONSTRAINT IF EXISTS shifts_number_range,
  DROP CONSTRAINT IF EXISTS shifts_end_after_start,
  DROP CONSTRAINT IF EXISTS shifts_status_end_time_consistent,
  DROP CONSTRAINT IF EXISTS shifts_employee_date_number_unique,
  ADD CONSTRAINT shifts_number_range CHECK (shift_number BETWEEN 1 AND 3),
  ADD CONSTRAINT shifts_end_after_start CHECK (end_time IS NULL OR end_time >= start_time),
  ADD CONSTRAINT shifts_status_end_time_consistent CHECK (
    (status = 'open' AND end_time IS NULL) OR (status = 'closed' AND end_time IS NOT NULL)
  ),
  ADD CONSTRAINT shifts_employee_date_number_unique UNIQUE (employee_id, date, shift_number);
CREATE UNIQUE INDEX IF NOT EXISTS shifts_one_open_per_employee_day_idx
  ON public.shifts (employee_id, date)
  WHERE (status = 'open');

-- fawry
ALTER TABLE public.fawry
  ALTER COLUMN opening SET NOT NULL,
  ALTER COLUMN additions SET NOT NULL,
  ALTER COLUMN collections SET NOT NULL,
  ALTER COLUMN closing SET NOT NULL,
  DROP CONSTRAINT IF EXISTS fawry_amounts_nonneg,
  DROP CONSTRAINT IF EXISTS fawry_machine_name_nonempty,
  ADD CONSTRAINT fawry_amounts_nonneg CHECK (
    opening >= 0 AND additions >= 0 AND collections >= 0 AND closing >= 0
  ),
  ADD CONSTRAINT fawry_machine_name_nonempty CHECK (char_length(trim(machine_name)) > 0);

-- drawer
ALTER TABLE public.drawer
  ALTER COLUMN opening SET NOT NULL,
  ALTER COLUMN closing SET NOT NULL,
  DROP CONSTRAINT IF EXISTS drawer_amounts_nonneg,
  ADD CONSTRAINT drawer_amounts_nonneg CHECK (opening >= 0 AND closing >= 0);

-- drawer_movements
ALTER TABLE public.drawer_movements
  DROP CONSTRAINT IF EXISTS drawer_movements_amount_nonneg,
  DROP CONSTRAINT IF EXISTS drawer_movements_amount_positive,
  ADD CONSTRAINT drawer_movements_amount_positive CHECK (amount > 0);

-- wallets (do NOT restrict closing >= 0; transfer can occur before opening is entered)
ALTER TABLE public.wallets
  ALTER COLUMN opening SET NOT NULL,
  ALTER COLUMN closing SET NOT NULL,
  DROP CONSTRAINT IF EXISTS wallets_opening_nonneg,
  DROP CONSTRAINT IF EXISTS wallets_name_nonempty,
  ADD CONSTRAINT wallets_opening_nonneg CHECK (opening >= 0),
  ADD CONSTRAINT wallets_name_nonempty CHECK (char_length(trim(wallet_name)) > 0);

-- instagram (do NOT restrict closing >= 0; outgoing InstaPay can occur before opening is entered)
ALTER TABLE public.instagram
  ALTER COLUMN opening SET NOT NULL,
  ALTER COLUMN closing SET NOT NULL,
  DROP CONSTRAINT IF EXISTS instagram_opening_nonneg,
  ADD CONSTRAINT instagram_opening_nonneg CHECK (opening >= 0);

-- instapay_transactions
ALTER TABLE public.instapay_transactions
  ALTER COLUMN employee_id SET NOT NULL,
  ALTER COLUMN type SET NOT NULL,
  ALTER COLUMN commission SET NOT NULL,
  DROP CONSTRAINT IF EXISTS instapay_amount_nonneg,
  DROP CONSTRAINT IF EXISTS instapay_amount_positive,
  DROP CONSTRAINT IF EXISTS instapay_type_check,
  ADD CONSTRAINT instapay_amount_positive CHECK (amount > 0),
  ADD CONSTRAINT instapay_type_check CHECK (type IN ('in', 'out'));

-- transfers
ALTER TABLE public.transfers
  ALTER COLUMN employee_id SET NOT NULL,
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN service_fee SET NOT NULL,
  ALTER COLUMN is_receive SET NOT NULL,
  ALTER COLUMN created_at SET NOT NULL,
  DROP CONSTRAINT IF EXISTS transfers_amount_nonneg,
  DROP CONSTRAINT IF EXISTS transfers_amount_positive,
  DROP CONSTRAINT IF EXISTS transfers_status_check,
  DROP CONSTRAINT IF EXISTS transfers_wallet_index_check,
  DROP CONSTRAINT IF EXISTS transfers_completed_at_consistent,
  DROP CONSTRAINT IF EXISTS transfers_sms_id_fkey,
  ADD CONSTRAINT transfers_amount_positive CHECK (amount > 0),
  ADD CONSTRAINT transfers_status_check CHECK (status IN ('pending', 'completed', 'ambiguous', 'failed')),
  ADD CONSTRAINT transfers_wallet_index_check CHECK (wallet_index BETWEEN 0 AND 4),
  ADD CONSTRAINT transfers_completed_at_consistent CHECK (
    (status = 'completed' AND completed_at IS NOT NULL)
    OR (status <> 'completed' AND completed_at IS NULL)
  ),
  ADD CONSTRAINT transfers_sms_id_fkey FOREIGN KEY (sms_id) REFERENCES public.sms_transactions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_transfers_sms_id ON public.transfers(sms_id);
CREATE INDEX IF NOT EXISTS idx_transfers_shift_wallet_created ON public.transfers(shift_id, wallet_index, created_at DESC);

-- sms_transactions
ALTER TABLE public.sms_transactions
  ALTER COLUMN shift_id SET NOT NULL,
  ALTER COLUMN service_fee SET NOT NULL,
  ALTER COLUMN category SET NOT NULL,
  ALTER COLUMN processed SET NOT NULL,
  DROP CONSTRAINT IF EXISTS sms_amount_nonneg,
  DROP CONSTRAINT IF EXISTS sms_service_fee_nonneg,
  DROP CONSTRAINT IF EXISTS sms_wallet_index_check,
  DROP CONSTRAINT IF EXISTS sms_category_check,
  ADD CONSTRAINT sms_amount_nonneg CHECK (amount IS NULL OR amount >= 0),
  ADD CONSTRAINT sms_service_fee_nonneg CHECK (service_fee >= 0),
  ADD CONSTRAINT sms_wallet_index_check CHECK (wallet_index IS NULL OR wallet_index BETWEEN 0 AND 4),
  ADD CONSTRAINT sms_category_check CHECK (
    category IN ('transfer_sent', 'transfer_received', 'balance', 'cashback', 'unknown', 'rejected_untrusted')
  );
CREATE INDEX IF NOT EXISTS idx_sms_shift_created ON public.sms_transactions(shift_id, created_at DESC);

-- wallet_balance_log
ALTER TABLE public.wallet_balance_log
  ALTER COLUMN shift_id SET NOT NULL,
  DROP CONSTRAINT IF EXISTS wallet_balance_log_amount_nonneg,
  DROP CONSTRAINT IF EXISTS wallet_balance_log_change_type_check,
  ADD CONSTRAINT wallet_balance_log_amount_nonneg CHECK (amount >= 0),
  ADD CONSTRAINT wallet_balance_log_change_type_check CHECK (
    change_type IN ('transfer_sent', 'transfer_received', 'balance_set', 'cashback')
  );

-- system_logs
ALTER TABLE public.system_logs
  DROP CONSTRAINT IF EXISTS system_logs_event_type_nonempty,
  ADD CONSTRAINT system_logs_event_type_nonempty CHECK (char_length(trim(event_type)) > 0);


-- 4. Hardened RLS policies & least privilege grants
-- ============================================================
REVOKE UPDATE, DELETE ON public.system_logs FROM authenticated;
REVOKE UPDATE ON public.wallet_balance_log FROM authenticated;
REVOKE INSERT, DELETE ON public.users FROM authenticated;

-- shifts
DROP POLICY IF EXISTS shifts_insert ON public.shifts;
CREATE POLICY shifts_insert ON public.shifts
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.my_role()) = 'admin'
    OR (
      (SELECT private.my_role()) = 'employee'
      AND employee_id = (SELECT auth.uid())
      AND NOT (branch_id IS DISTINCT FROM (SELECT private.my_branch()))
      AND status = 'open'
      AND end_time IS NULL
    )
  );

DROP POLICY IF EXISTS shifts_update ON public.shifts;
CREATE POLICY shifts_update ON public.shifts
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.my_role()) = 'admin'
    OR (
      status = 'open'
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
      AND (
        employee_id = (SELECT auth.uid())
        OR (
          (SELECT private.my_role()) = 'branch_manager'
          AND branch_id = (SELECT private.my_branch())
        )
      )
    )
  );

-- Shift child tables with full employee CRUD only while shift is open (admin always allowed)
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
               OR (s.employee_id = (SELECT auth.uid()) AND s.status = ''open''))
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
               OR (s.employee_id = (SELECT auth.uid()) AND s.status = ''open''))
         )
       )
       WITH CHECK (
         EXISTS (
           SELECT 1 FROM public.shifts s
           WHERE s.id = %I.shift_id
             AND ((SELECT private.my_role()) = ''admin''
               OR (s.employee_id = (SELECT auth.uid()) AND s.status = ''open''))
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
               OR (s.employee_id = (SELECT auth.uid()) AND s.status = ''open''))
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
      employee_id = (SELECT auth.uid())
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
      employee_id = (SELECT auth.uid())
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
      employee_id = (SELECT auth.uid())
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
      status <> 'completed'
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
          OR (s.employee_id = (SELECT auth.uid()) AND s.status = 'open'))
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
          OR (s.employee_id = (SELECT auth.uid()) AND s.status = 'open'))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.shifts s
      WHERE s.id = sms_transactions.shift_id
        AND ((SELECT private.my_role()) = 'admin'
          OR (s.employee_id = (SELECT auth.uid()) AND s.status = 'open'))
    )
  );

DROP POLICY IF EXISTS sms_transactions_delete ON public.sms_transactions;
CREATE POLICY sms_transactions_delete ON public.sms_transactions
  FOR DELETE TO authenticated
  USING ((SELECT private.my_role()) = 'admin');

-- wallet_balance_log (append-only for employees)
DROP POLICY IF EXISTS wallet_balance_log_insert ON public.wallet_balance_log;
CREATE POLICY wallet_balance_log_insert ON public.wallet_balance_log
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.shifts s
      WHERE s.id = wallet_balance_log.shift_id
        AND ((SELECT private.my_role()) = 'admin'
          OR (s.employee_id = (SELECT auth.uid()) AND s.status = 'open'))
    )
  );

DROP POLICY IF EXISTS wallet_balance_log_update ON public.wallet_balance_log;

DROP POLICY IF EXISTS wallet_balance_log_delete ON public.wallet_balance_log;
CREATE POLICY wallet_balance_log_delete ON public.wallet_balance_log
  FOR DELETE TO authenticated
  USING ((SELECT private.my_role()) = 'admin');


-- 5. Immutability, ownership, updated_at, and audit triggers
-- ============================================================
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'branches',
    'users',
    'shifts',
    'fawry',
    'drawer',
    'drawer_movements',
    'wallets',
    'instagram',
    'transfers',
    'instapay_transactions'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_set_updated_at ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_set_updated_at
         BEFORE UPDATE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION private.set_updated_at()',
      tbl, tbl
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_shifts_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.status = 'open' AND NEW.status = 'closed' THEN
    NEW.closed_by := COALESCE(NEW.closed_by, auth.uid());
    IF NOT private.is_privileged() THEN
      NEW.end_time := GREATEST(now(), OLD.start_time);
    ELSE
      NEW.end_time := COALESCE(NEW.end_time, GREATEST(now(), OLD.start_time));
    END IF;
  END IF;

  IF NOT private.is_privileged() THEN
    IF OLD.status = 'closed' THEN
      RAISE EXCEPTION 'لا يمكن تعديل وردية مغلقة' USING ERRCODE = '42501';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.date IS DISTINCT FROM OLD.date
       OR NEW.start_time IS DISTINCT FROM OLD.start_time
       OR NEW.shift_number IS DISTINCT FROM OLD.shift_number
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'لا يمكن تعديل بيانات الوردية الأساسية' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_shifts_update() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.guard_shifts_update() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_shifts_update ON public.shifts;
CREATE TRIGGER trg_guard_shifts_update
  BEFORE UPDATE ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION private.guard_shifts_update();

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
        RAISE EXCEPTION 'لا يمكن تعديل تحويل مكتمل' USING ERRCODE = '42501';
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

DROP TRIGGER IF EXISTS trg_guard_transfers_mutation ON public.transfers;
CREATE TRIGGER trg_guard_transfers_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON public.transfers
  FOR EACH ROW EXECUTE FUNCTION private.guard_transfers_mutation();

CREATE OR REPLACE FUNCTION private.guard_instapay_mutation()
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
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NOT private.is_privileged()
       AND (NEW.shift_id IS DISTINCT FROM OLD.shift_id
            OR NEW.employee_id IS DISTINCT FROM OLD.employee_id) THEN
      RAISE EXCEPTION 'لا يمكن تعديل ملكية عملية إنستاباي' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_instapay_mutation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.guard_instapay_mutation() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_instapay_mutation ON public.instapay_transactions;
CREATE TRIGGER trg_guard_instapay_mutation
  BEFORE INSERT OR UPDATE ON public.instapay_transactions
  FOR EACH ROW EXECUTE FUNCTION private.guard_instapay_mutation();

CREATE OR REPLACE FUNCTION private.guard_sms_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_privileged() THEN
    IF NEW.shift_id IS DISTINCT FROM OLD.shift_id
       OR NEW.sender IS DISTINCT FROM OLD.sender
       OR NEW.body IS DISTINCT FROM OLD.body
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.service_fee IS DISTINCT FROM OLD.service_fee
       OR NEW.type IS DISTINCT FROM OLD.type
       OR NEW.wallet_index IS DISTINCT FROM OLD.wallet_index
       OR NEW.transaction_ref IS DISTINCT FROM OLD.transaction_ref
       OR NEW.network IS DISTINCT FROM OLD.network
       OR NEW.sim_number IS DISTINCT FROM OLD.sim_number
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'لا يمكن تعديل بيانات الرسالة الأصلية' USING ERRCODE = '42501';
    END IF;

    IF OLD.matched_transfer_id IS NOT NULL
       AND NEW.matched_transfer_id IS DISTINCT FROM OLD.matched_transfer_id THEN
      RAISE EXCEPTION 'لا يمكن إعادة ربط رسالة مرتبطة بتحويل' USING ERRCODE = '42501';
    END IF;

    IF NEW.category IS DISTINCT FROM OLD.category
       AND NEW.category <> 'rejected_untrusted' THEN
      RAISE EXCEPTION 'لا يمكن تغيير تصنيف الرسالة' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_sms_update() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.guard_sms_update() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_sms_update ON public.sms_transactions;
CREATE TRIGGER trg_guard_sms_update
  BEFORE UPDATE ON public.sms_transactions
  FOR EACH ROW EXECUTE FUNCTION private.guard_sms_update();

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
       OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password THEN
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
REVOKE ALL ON FUNCTION private.guard_users_update() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.guard_users_update() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_users_update ON public.users;
CREATE TRIGGER trg_guard_users_update
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION private.guard_users_update();

CREATE OR REPLACE FUNCTION private.write_audit_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_record_id uuid;
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_record_id := NEW.id;
    v_old := NULL;
    v_new := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_record_id := NEW.id;
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
  ELSE
    v_record_id := OLD.id;
    v_old := to_jsonb(OLD);
    v_new := NULL;
  END IF;

  INSERT INTO public.audit_logs (
    table_name, record_id, action, actor_id, actor_role, old_data, new_data
  ) VALUES (
    TG_TABLE_NAME,
    v_record_id,
    TG_OP,
    auth.uid(),
    COALESCE((SELECT private.my_role()), NULLIF(current_setting('role', true), 'none')),
    v_old,
    v_new
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.write_audit_log() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.write_audit_log() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_audit_shifts_insert ON public.shifts;
CREATE TRIGGER trg_audit_shifts_insert
  AFTER INSERT ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION private.write_audit_log();

DROP TRIGGER IF EXISTS trg_audit_shifts_status ON public.shifts;
CREATE TRIGGER trg_audit_shifts_status
  AFTER UPDATE ON public.shifts
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION private.write_audit_log();

DROP TRIGGER IF EXISTS trg_audit_transfers_status ON public.transfers;
CREATE TRIGGER trg_audit_transfers_status
  AFTER UPDATE ON public.transfers
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION private.write_audit_log();

DROP TRIGGER IF EXISTS trg_audit_transfers_delete ON public.transfers;
CREATE TRIGGER trg_audit_transfers_delete
  AFTER DELETE ON public.transfers
  FOR EACH ROW EXECUTE FUNCTION private.write_audit_log();

DROP TRIGGER IF EXISTS trg_audit_drawer_movements ON public.drawer_movements;
CREATE TRIGGER trg_audit_drawer_movements
  AFTER UPDATE OR DELETE ON public.drawer_movements
  FOR EACH ROW EXECUTE FUNCTION private.write_audit_log();

DROP TRIGGER IF EXISTS trg_audit_instapay_transactions ON public.instapay_transactions;
CREATE TRIGGER trg_audit_instapay_transactions
  AFTER UPDATE OR DELETE ON public.instapay_transactions
  FOR EACH ROW EXECUTE FUNCTION private.write_audit_log();

DROP TRIGGER IF EXISTS trg_audit_users ON public.users;
CREATE TRIGGER trg_audit_users
  AFTER UPDATE ON public.users
  FOR EACH ROW
  WHEN (
    OLD.role IS DISTINCT FROM NEW.role
    OR OLD.branch_id IS DISTINCT FROM NEW.branch_id
    OR OLD.name IS DISTINCT FROM NEW.name
  )
  EXECUTE FUNCTION private.write_audit_log();


-- 6. Atomic RPCs & server-side profit summary view
-- ============================================================
CREATE OR REPLACE FUNCTION public.start_shift()
RETURNS public.shifts
LANGUAGE plpgsql
SECURITY DEFINER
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

  SELECT u.role, u.branch_id
  INTO v_role, v_branch_id
  FROM public.users u
  WHERE u.id = v_uid
  FOR UPDATE;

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

CREATE OR REPLACE FUNCTION public.confirm_transfer(
  p_transfer_id uuid,
  p_sms_id uuid DEFAULT NULL,
  p_service_fee numeric DEFAULT NULL
)
RETURNS public.transfers
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tx public.transfers;
BEGIN
  SELECT * INTO v_tx
  FROM public.transfers t
  WHERE t.id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND OR v_tx.status NOT IN ('pending', 'ambiguous') THEN
    RETURN NULL;
  END IF;

  UPDATE public.transfers
  SET status = 'completed',
      sms_id = COALESCE(p_sms_id, sms_id),
      service_fee = COALESCE(p_service_fee, service_fee, 0),
      completed_at = now()
  WHERE id = p_transfer_id
  RETURNING * INTO v_tx;

  IF p_sms_id IS NOT NULL THEN
    UPDATE public.sms_transactions
    SET matched_transfer_id = p_transfer_id,
        processed = true
    WHERE id = p_sms_id
      AND matched_transfer_id IS NULL;
  END IF;

  RETURN v_tx;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_transfer(uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_transfer(uuid, uuid, numeric) TO authenticated;

CREATE OR REPLACE VIEW public.shift_profit_summary
WITH (security_invoker = true) AS
SELECT
  s.id AS shift_id,
  s.branch_id,
  s.employee_id,
  s.date,
  s.status,
  (
    COALESCE(f.opening, 0) + COALESCE(f.additions, 0)
    + COALESCE(d.opening, 0)
    + COALESCE(w.opening, 0)
    + COALESCE(ig.opening, 0)
    + COALESCE(dm.in_total, 0)
  ) AS total_in,
  (
    COALESCE(f.closing, 0) + COALESCE(f.collections, 0)
    + COALESCE(d.closing, 0)
    + COALESCE(w.closing, 0)
    + COALESCE(ig.closing, 0)
    + COALESCE(dm.out_total, 0)
  ) AS total_out,
  (
    (
      COALESCE(f.closing, 0) + COALESCE(f.collections, 0)
      + COALESCE(d.closing, 0)
      + COALESCE(w.closing, 0)
      + COALESCE(ig.closing, 0)
      + COALESCE(dm.out_total, 0)
    )
    -
    (
      COALESCE(f.opening, 0) + COALESCE(f.additions, 0)
      + COALESCE(d.opening, 0)
      + COALESCE(w.opening, 0)
      + COALESCE(ig.opening, 0)
      + COALESCE(dm.in_total, 0)
    )
  ) AS net_profit,
  COALESCE(tr.completed_count, 0) AS transfers_completed_count,
  COALESCE(tr.completed_total, 0) AS transfers_completed_total,
  COALESCE(ip.in_total, 0) AS instapay_in_total,
  COALESCE(ip.out_total, 0) AS instapay_out_total
FROM public.shifts s
LEFT JOIN (
  SELECT
    shift_id,
    SUM(opening) AS opening,
    SUM(additions) AS additions,
    SUM(collections) AS collections,
    SUM(closing) AS closing
  FROM public.fawry
  GROUP BY shift_id
) f ON f.shift_id = s.id
LEFT JOIN public.drawer d ON d.shift_id = s.id
LEFT JOIN (
  SELECT
    shift_id,
    SUM(opening) AS opening,
    SUM(closing) AS closing
  FROM public.wallets
  GROUP BY shift_id
) w ON w.shift_id = s.id
LEFT JOIN public.instagram ig ON ig.shift_id = s.id
LEFT JOIN (
  SELECT
    shift_id,
    SUM(CASE WHEN type = 'in' THEN amount ELSE 0 END) AS in_total,
    SUM(CASE WHEN type = 'out' THEN amount ELSE 0 END) AS out_total
  FROM public.drawer_movements
  GROUP BY shift_id
) dm ON dm.shift_id = s.id
LEFT JOIN (
  SELECT
    shift_id,
    COUNT(*) FILTER (WHERE status = 'completed')::integer AS completed_count,
    COALESCE(SUM(amount) FILTER (WHERE status = 'completed'), 0) AS completed_total
  FROM public.transfers
  GROUP BY shift_id
) tr ON tr.shift_id = s.id
LEFT JOIN (
  SELECT
    shift_id,
    COALESCE(SUM(CASE WHEN type <> 'out' THEN amount ELSE 0 END), 0) AS in_total,
    COALESCE(SUM(CASE WHEN type = 'out' THEN amount ELSE 0 END), 0) AS out_total
  FROM public.instapay_transactions
  GROUP BY shift_id
) ip ON ip.shift_id = s.id;

REVOKE ALL ON public.shift_profit_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shift_profit_summary TO authenticated;
GRANT ALL ON public.shift_profit_summary TO service_role;
