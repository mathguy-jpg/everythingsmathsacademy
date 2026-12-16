# EMA AI Study Assistant — secure function setup

The learner page calls the Supabase Edge Function `ema-ai-study-assistant`. The function verifies the signed-in Supabase user, checks the learner profile and subject access, and calls the OpenAI Responses API from the server. The OpenAI key is never sent to the browser.

## Required Supabase function secrets

Add these in Supabase Dashboard → Project Settings → Edge Functions → Secrets (or the project's Edge Function secrets screen):

- `OPENAI_API_KEY` — an OpenAI API key created for the academy.
- `EMA_OPENAI_MODEL` — optional model override; the current source default is `gpt-5-mini`.

Supabase normally provides `SUPABASE_URL` and `SUPABASE_ANON_KEY` to Edge Functions. If they are not present in this project, configure them as secrets too.

## Deploy

From the repository root, after the secrets have been configured:

```bash
supabase functions deploy ema-ai-study-assistant
```

Keep JWT verification enabled. The function also verifies the bearer token and checks the learner's profile and subject access.

## Important

- The function uses the learner's grade from the database, not the grade supplied by the browser.
- The learner must have the selected subject in `profiles.subject_access`.
- Requests use the OpenAI Responses API with `store: false`.
- AI usage may incur charges on the academy's OpenAI API account. Set usage limits and monitor usage in the OpenAI platform before making the assistant available to all learners.
- The current browser interface keeps the active conversation in page memory only. Persistent, cross-device conversation history is not implemented in this first foundation.
- Voice conversation is not included in this foundation.
