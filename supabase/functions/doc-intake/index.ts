// Esenkim Faz 6 — doc-intake: kişisel API anahtarını (x-api-key) doğrular ve
// o kullanıcı adına NORMAL bir Supabase oturumu döndürür.
//
// Neden oturum: Claude Code (scripts/esenkim) uygulamanın AYNI servislerini bu
// oturumla çağırır → RLS, tenant ve yetkiler elle kullanımla birebir aynıdır;
// servis rolü ile veri yazılmaz.
//
// Deploy: verify_jwt=false (kimlik = API anahtarı). Gerekli env (Supabase otomatik verir):
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "x-api-key, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const apiKey = req.headers.get("x-api-key") ?? "";
  if (!/^esk_[a-f0-9]{48}$/.test(apiKey)) return json({ error: "Geçersiz API anahtarı" }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const hash = await sha256(apiKey);
  const { data: key, error } = await admin
    .from("api_keys")
    .select("id, tenant_id, user_id, name, revoked_at")
    .eq("key_hash", hash)
    .maybeSingle();
  if (error) return json({ error: "Anahtar doğrulanamadı" }, 500);
  if (!key || key.revoked_at) return json({ error: "Anahtar geçersiz veya iptal edilmiş" }, 401);

  const { data: u, error: uErr } = await admin.auth.admin.getUserById(key.user_id);
  if (uErr || !u?.user?.email) return json({ error: "Kullanıcı bulunamadı" }, 401);

  const { data: profile } = await admin.from("profiles").select("is_active, tenant_id").eq("id", key.user_id).maybeSingle();
  if (profile && (profile.is_active === false || (profile.tenant_id && profile.tenant_id !== key.tenant_id))) {
    return json({ error: "Kullanıcı pasif veya tenant uyuşmuyor" }, 403);
  }

  // E-posta göndermeden tek kullanımlık giriş bağlantısı üret → oturuma çevir
  const { data: link, error: lErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  const tokenHash = link?.properties?.hashed_token;
  if (lErr || !tokenHash) return json({ error: "Oturum üretilemedi" }, 500);

  const anon = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
  const { data: v, error: vErr } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  if (vErr || !v.session) return json({ error: "Oturum doğrulanamadı" }, 500);

  await admin.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id);
  await admin.from("api_audit_log").insert({
    tenant_id: key.tenant_id, api_key_id: key.id, user_id: key.user_id, action: "session", target: key.name,
  });

  return json({
    access_token: v.session.access_token,
    refresh_token: v.session.refresh_token,
    expires_at: v.session.expires_at,
    user: { id: key.user_id, email: u.user.email },
    tenant_id: key.tenant_id,
    api_key_id: key.id,
  });
});
