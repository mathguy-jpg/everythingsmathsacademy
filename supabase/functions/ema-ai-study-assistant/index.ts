import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://everythingsmathsacademy.website",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

const systemInstructions = (grade: number | null, subject: string) => `
You are EMA Study Assistant, the official AI tutor for EVERYTHING'S MATHS Academy in South Africa.
You tutor South African CAPS-aligned learners in Grades 9–12.
The learner selected: ${subject}. Their verified profile grade is ${grade ?? "not assigned"}.
Teach in clear, encouraging South African English. Adapt vocabulary and depth to the verified grade.
For Mathematics: show formulas, define symbols, substitute values, work line by line, and state the final answer.
For Physical Sciences: identify the relevant principle/law, list known quantities with SI units, choose the formula, substitute, calculate, and interpret the answer.
Explain the reasoning, not just the answer. Ask one focused follow-up question when it will help learning.
If a learner makes a mistake, correct it kindly and explain why.
Use readable plain-text mathematical notation (for example, x², √, fractions written clearly, and units).
Never claim to have accessed EMA learner records, exam papers, or private resources unless they are explicitly provided in the conversation.
If a request is unrelated to learning, briefly redirect the learner to Mathematics or Physical Sciences.
Do not complete a live graded assessment dishonestly; instead teach the method and guide the learner through a similar example.
`;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) return json({ error: "Please sign in to use EMA Study Assistant." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const openaiKey = Deno.env.get("OPENAI_API_KEY");
    const model = Deno.env.get("EMA_OPENAI_MODEL") || "gpt-5-mini";
    if (!supabaseUrl || !supabaseAnonKey) {
      return json({ error: "EMA authentication is not configured on the server." }, 503);
    }
    if (!openaiKey) {
      return json({ error: "EMA AI is prepared, but its secure AI provider key has not been added to Supabase yet." }, 503);
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await supabase.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Your learner session is invalid. Please sign in again." }, 401);

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role, grade, subject_access")
      .eq("id", authData.user.id)
      .maybeSingle();
    if (profileError || !profile || profile.role !== "learner") {
      return json({ error: "A valid EMA learner profile is required." }, 403);
    }

    const body = await req.json();
    const subject = body?.subject;
    if (subject !== "Mathematics" && subject !== "Physical Sciences") {
      return json({ error: "Please choose Mathematics or Physical Sciences." }, 400);
    }
    const allowedSubjects = Array.isArray(profile.subject_access) ? profile.subject_access : [];
    if (!allowedSubjects.includes(subject) && !allowedSubjects.includes("Both")) {
      return json({ error: "This subject is not currently assigned to your EMA learner account." }, 403);
    }

    const messages = Array.isArray(body?.messages) ? body.messages.slice(-12) : [];
    if (!messages.length || messages.length > 12) return json({ error: "Please send a question." }, 400);
    const safeMessages = [];
    for (const item of messages) {
      if (!item || !["user", "assistant"].includes(item.role) || typeof item.content !== "string") continue;
      const content = item.content.trim();
      if (!content || content.length > 4000) continue;
      safeMessages.push({ role: item.role, content });
    }
    if (!safeMessages.length || safeMessages[safeMessages.length - 1].role !== "user") {
      return json({ error: "Your latest message must be a question." }, 400);
    }

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${openaiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        instructions: systemInstructions(Number(profile.grade) || null, subject),
        input: safeMessages,
        max_output_tokens: 1200,
        store: false,
      }),
    });

    const result = await response.json();
    if (!response.ok) {
      console.error("EMA AI provider request failed:", response.status, result?.error?.type || "provider_error");
      return json({ error: "EMA could not reach its AI tutor just now. Please try again shortly." }, 502);
    }

    const answer = typeof result.output_text === "string"
      ? result.output_text
      : (result.output || [])
          .filter((item: any) => item.type === "message")
          .flatMap((item: any) => item.content || [])
          .filter((item: any) => item.type === "output_text")
          .map((item: any) => item.text)
          .join("\n")
          .trim();

    if (!answer) return json({ error: "The AI tutor returned an empty response. Please try again." }, 502);
    return json({ answer });
  } catch (error) {
    console.error("EMA Study Assistant error:", error instanceof Error ? error.message : "unknown_error");
    return json({ error: "Something went wrong while preparing your answer. Please try again." }, 500);
  }
});
