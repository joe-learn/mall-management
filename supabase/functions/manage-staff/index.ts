import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// manage-staff: the only place where Auth users are created / deleted / reset.
// The secret key never leaves the server. Every call must come from a signed-in user:
//   - change_own_password: any signed-in user (verifies the current password first)
//   - everything else: admin only
// verify_jwt is false on purpose: the gateway check does not understand the new API keys,
// so the function verifies the caller's access token itself (see authenticate()).

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STAFF_ROLES = ["employee", "branch_manager"];

function adminClient() {
  let key: string | undefined;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    key = keys["default"] ?? Object.values(keys)[0] as string | undefined;
  } catch (_) { /* fall through */ }
  key = key ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function authenticate(admin: ReturnType<typeof adminClient>, req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: profile } = await admin
    .from("users").select("id, role, email, is_active").eq("id", data.user.id).maybeSingle();
  if (!profile || profile.is_active === false) return null;
  return profile;
}

// 8+ characters with at least one letter and one number. Easy to type, hard to guess.
function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return "كلمة السر لازم تكون 8 حروف على الأقل";
  if (!/\p{L}/u.test(pw) || !/\d/.test(pw)) return "كلمة السر لازم تحتوي على حروف وأرقام";
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = adminClient();

  const caller = await authenticate(admin, req);
  if (!caller) return json({ error: "غير مصرح، سجّل الدخول من جديد" }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "بيانات غير صالحة" }, 400); }

  // --- Any signed-in user: change my own password -------------------------------------
  if (body.action === "change_own_password") {
    const current = String(body.current_password ?? "");
    const next = String(body.new_password ?? "");
    if (!current) return json({ error: "اكتب كلمة السر الحالية" }, 400);
    const problem = passwordProblem(next);
    if (problem) return json({ error: problem }, 400);
    if (next === current) return json({ error: "كلمة السر الجديدة لازم تختلف عن الحالية" }, 400);

    // Prove the person at the keyboard knows the current password.
    // Use a throwaway client: signInWithPassword stores the user's session inside the client,
    // and every later query on it would then run as that user (under RLS) instead of as the server.
    const verifier = adminClient();
    const { error: verifyErr } = await verifier.auth.signInWithPassword({ email: caller.email, password: current });
    if (verifyErr) return json({ error: "كلمة السر الحالية غير صحيحة", code: "BAD_CURRENT" }, 400);

    const { error: updErr } = await admin.auth.admin.updateUserById(caller.id, { password: next });
    if (updErr) return json({ error: updErr.message }, 500);
    const { error: flagErr } = await admin.from("users").update({ must_change_password: false }).eq("id", caller.id);
    if (flagErr) return json({ error: "تم تغيير كلمة السر لكن تعذر تحديث الحساب: " + flagErr.message }, 500);
    return json({ ok: true });
  }

  // --- Everything below is admin only ------------------------------------------------
  if (caller.role !== "admin") return json({ error: "هذه العملية للأدمن فقط" }, 403);

  switch (body.action) {
    case "create": {
      const name = String(body.name ?? "").trim();
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      const role = String(body.role ?? "employee");
      const branch_id = String(body.branch_id ?? "");

      if (!name) return json({ error: "الاسم مطلوب" }, 400);
      if (!EMAIL.test(email)) return json({ error: "البريد الإلكتروني غير صالح" }, 400);
      if (password.length < 8) return json({ error: "كلمة السر لازم تكون 8 حروف على الأقل" }, 400);
      if (!STAFF_ROLES.includes(role)) return json({ error: "الدور لازم يكون employee أو branch_manager" }, 400);
      if (!UUID.test(branch_id)) return json({ error: "اختار الفرع" }, 400);

      const { data: branch } = await admin.from("branches").select("id").eq("id", branch_id).maybeSingle();
      if (!branch) return json({ error: "الفرع غير موجود" }, 400);

      const { data: existing } = await admin.from("users").select("id").ilike("email", email).maybeSingle();
      if (existing) return json({ error: "البريد الإلكتروني مستخدم بالفعل" }, 409);

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { name },
      });
      if (createErr || !created?.user) {
        return json({ error: createErr?.message ?? "تعذر إنشاء الحساب" }, 400);
      }

      // New accounts must choose their own password on first login.
      const { error: insErr } = await admin.from("users").insert({
        id: created.user.id, name, email, role, branch_id, must_change_password: true, is_active: true,
      });
      if (insErr) {
        await admin.auth.admin.deleteUser(created.user.id); // rollback, no orphan login
        return json({ error: "تعذر حفظ بيانات الموظف: " + insErr.message }, 500);
      }
      return json({ ok: true, user: { id: created.user.id, name, email, role, branch_id } });
    }

    case "delete": {
      const id = String(body.id ?? "");
      if (!UUID.test(id)) return json({ error: "معرّف غير صالح" }, 400);
      if (id === caller.id) return json({ error: "مينفعش تمسح حسابك" }, 400);

      const { data: target } = await admin.from("users").select("id, role").eq("id", id).maybeSingle();
      if (target?.role === "admin") return json({ error: "مينفعش تمسح أدمن" }, 403);

      // Never silently wipe financial history.
      const counts = await Promise.all([
        admin.from("shifts").select("id", { count: "exact", head: true }).eq("employee_id", id),
        admin.from("transfers").select("id", { count: "exact", head: true }).eq("employee_id", id),
        admin.from("instapay_transactions").select("id", { count: "exact", head: true }).eq("employee_id", id),
      ]);
      if (counts.some((c) => (c.count ?? 0) > 0)) {
        return json({
          error: "الموظف ده عليه ورديات أو تحويلات مسجلة، مينفعش يتمسح. استخدم إيقاف الحساب بدل المسح.",
          code: "HAS_HISTORY",
        }, 409);
      }

      const { error: delRowErr } = await admin.from("users").delete().eq("id", id);
      if (delRowErr) return json({ error: delRowErr.message }, 500);
      const { error: delAuthErr } = await admin.auth.admin.deleteUser(id);
      if (delAuthErr && !/not found/i.test(delAuthErr.message)) return json({ error: delAuthErr.message }, 500);
      return json({ ok: true });
    }

    case "set_active": {
      // Suspend / re-enable a login without touching any history.
      const id = String(body.id ?? "");
      if (!UUID.test(id)) return json({ error: "معرّف غير صالح" }, 400);
      if (id === caller.id) return json({ error: "مينفعش توقف حسابك" }, 400);
      const { data: target } = await admin.from("users").select("id, role").eq("id", id).maybeSingle();
      if (!target) return json({ error: "الموظف غير موجود" }, 404);
      if (target.role === "admin") return json({ error: "مينفعش توقف أدمن" }, 403);
      const active = body.active === true;
      const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
      if (error) return json({ error: error.message }, 500);
      const { error: rowErr } = await admin.from("users").update({ is_active: active }).eq("id", id);
      if (rowErr) {
        await admin.auth.admin.updateUserById(id, { ban_duration: active ? "876000h" : "none" });
        return json({ error: "تعذر تحديث حالة الحساب: " + rowErr.message }, 500);
      }
      return json({ ok: true, active });
    }

    case "set_password": {
      // Admin resets someone's password: they must choose their own at next login.
      const id = String(body.id ?? "");
      const password = String(body.password ?? "");
      if (!UUID.test(id)) return json({ error: "معرّف غير صالح" }, 400);
      if (password.length < 8) return json({ error: "كلمة السر لازم تكون 8 حروف على الأقل" }, 400);
      const { data: target } = await admin.from("users").select("id, role").eq("id", id).maybeSingle();
      if (!target) return json({ error: "الموظف غير موجود" }, 404);
      if (target.role === "admin" && id !== caller.id) return json({ error: "مينفعش تغيّر باسورد أدمن تاني" }, 403);
      const { error } = await admin.auth.admin.updateUserById(id, { password });
      if (error) return json({ error: error.message }, 500);
      const { error: flagErr } = await admin.from("users").update({ must_change_password: id !== caller.id }).eq("id", id);
      if (flagErr) return json({ error: "تم تغيير كلمة السر لكن تعذر تحديث الحساب: " + flagErr.message }, 500);
      return json({ ok: true });
    }

    default:
      return json({ error: "action غير معروف" }, 400);
  }
});
