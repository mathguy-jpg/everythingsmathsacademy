import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    // Dedicated announcement relay settings keep this mailer isolated from the
    // existing Supabase authentication-email relay.
    const relayUrl = Deno.env.get("EMA_ANNOUNCEMENT_GMAIL_WEB_APP_URL");
    const relaySecret = Deno.env.get("EMA_ANNOUNCEMENT_GMAIL_RELAY_SECRET");

    if (!supabaseUrl || !anonKey || !serviceRoleKey || !relayUrl || !relaySecret) {
      return json({ error: "The EMA email service is not fully configured." }, 500);
    }

    const authorization = req.headers.get("Authorization");
    if (!authorization) return json({ error: "Administrator session required." }, 401);

    const token = authorization.replace(/^Bearer\s+/i, "");
    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Your session is invalid. Please sign in again." }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: adminProfile, error: adminError } = await admin
      .from("profiles").select("role").eq("id", authData.user.id).single();
    if (adminError || adminProfile?.role !== "admin") {
      return json({ error: "Administrator access required." }, 403);
    }

    const input = await req.json();
    const announcementId = String(input.announcement_id || "").trim();
    const requestedGrade = input.grade === null || input.grade === undefined || input.grade === ""
      ? null : Number(input.grade);
    if (!announcementId) return json({ error: "Announcement ID is required." }, 400);
    if (requestedGrade !== null && ![9, 10, 11, 12].includes(requestedGrade)) {
      return json({ error: "Choose a valid grade or all grades." }, 400);
    }

    const { data: announcement, error: announcementError } = await admin
      .from("announcements")
      .select("id,title,body,subject,grade,created_by")
      .eq("id", announcementId).single();
    if (announcementError || !announcement) return json({ error: "Announcement not found." }, 404);

    if (announcement.created_by && announcement.created_by !== authData.user.id) {
      return json({ error: "You can only email announcements published by your account." }, 403);
    }

    const grade = requestedGrade ?? announcement.grade ?? null;

    const { data: existing } = await admin
      .from("announcement_email_deliveries")
      .select("id,status")
      .eq("announcement_id", announcementId)
      .maybeSingle();
    if (existing && existing.status !== "failed") {
      return json({ error: "An email send has already been started for this announcement.", status: existing.status }, 409);
    }

    let deliveryId: string;
    if (existing) {
      const { data: updated, error: updateError } = await admin
        .from("announcement_email_deliveries")
        .update({ status: "sending", recipient_count: 0, error_message: null, completed_at: null })
        .eq("id", existing.id).select("id").single();
      if (updateError || !updated) return json({ error: "Could not restart the failed email delivery." }, 500);
      deliveryId = updated.id;
    } else {
      const { data: inserted, error: insertError } = await admin
        .from("announcement_email_deliveries")
        .insert({
          announcement_id: announcementId,
          created_by: authData.user.id,
          status: "sending",
          recipient_count: 0,
        })
        .select("id").single();
      if (insertError || !inserted) return json({ error: "Could not create the email delivery record." }, 500);
      deliveryId = inserted.id;
    }

    let query = admin.from("profiles")
      .select("full_name,email,grade,subject_access")
      .eq("status", "active")
      .eq("marketing_updates_opt_in", true)
      .in("role", ["learner", "parent"])
      .not("email", "is", null);

    if (grade !== null) query = query.eq("grade", grade);
    if (announcement.subject && announcement.subject !== "All") {
      query = query.contains("subject_access", [announcement.subject]);
    }

    const { data: profiles, error: profilesError } = await query;
    if (profilesError) throw new Error("Could not load opted-in recipients: " + profilesError.message);

    const recipients = (profiles || [])
      .filter((p: any) => typeof p.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()))
      .map((p: any) => ({ name: p.full_name || "Learner", email: p.email.trim() }));

    if (!recipients.length) {
      await admin.from("announcement_email_deliveries").update({
        status: "failed",
        recipient_count: 0,
        error_message: "No active recipients have opted in for regular email updates.",
        completed_at: new Date().toISOString(),
      }).eq("id", deliveryId);
      return json({ error: "No active recipients have opted in for regular email updates." }, 400);
    }

    if (recipients.length > 100) {
      await admin.from("announcement_email_deliveries").update({
        status: "failed",
        error_message: "Recipient limit is 100 per send. Narrow the grade selection.",
        completed_at: new Date().toISOString(),
      }).eq("id", deliveryId);
      return json({ error: "Recipient limit is 100 per send. Narrow the grade selection." }, 400);
    }

    const relayResponse = await fetch(relayUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: relaySecret,
        title: announcement.title,
        body: announcement.body,
        recipients,
        logo_url: "https://everythingsmathsacademy.website/logo.png.png",
        website_url: "https://everythingsmathsacademy.website",
      }),
    });

    const relayText = await relayResponse.text();
    let relayResult: any = {};
    try { relayResult = JSON.parse(relayText); } catch { /* invalid relay response */ }

    const sent = Number(relayResult.sent || 0);
    const failed = Number(relayResult.failed || 0);
    const success = relayResponse.ok && relayResult.success === true && failed === 0;

    await admin.from("announcement_email_deliveries").update({
      status: success ? "sent" : "failed",
      recipient_count: sent,
      error_message: success ? null : (relayResult.message || ("Email relay reported " + failed + " failed recipient(s).")),
      completed_at: new Date().toISOString(),
    }).eq("id", deliveryId);

    if (!success) return json({
      error: relayResult.message || "Some announcement emails could not be sent.",
      sent,
      failed,
    }, 502);

    return json({ success: true, sent, grade: grade ?? "all", subject: announcement.subject || "All" });
  } catch (error) {
    console.error("EMA announcement email error:", error);
    return json({ error: error instanceof Error ? error.message : "Unexpected email delivery error." }, 500);
  }
});
