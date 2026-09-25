# Groq Recipe Provider Design

## Goal

Make the deployed **Find recipes** flow generate three validated recipe suggestions without paid API usage during MVP testing. Use Groq's free tier and keep provider credentials exclusively in Supabase Edge Function secrets.

## Scope

This change covers recipe generation only. Photo recognition and exact nutrition lookup remain disabled until separate providers are configured. The existing pantry, authentication, recipe persistence, allergen enforcement, rate limiting, and client screens remain unchanged.

## Provider Choice

Use Groq's OpenAI-compatible Chat Completions API with the `openai/gpt-oss-120b` model. The model supports strict JSON-schema structured output on Groq and is currently available within Groq's free-plan limits. Provider availability and free limits are external constraints and may change.

Required server-side secrets:

- `RECIPE_AI_API_KEY`: Groq project API key
- `RECIPE_AI_API_URL`: `https://api.groq.com/openai/v1/chat/completions`
- `RECIPE_AI_MODEL`: `openai/gpt-oss-120b`

The key must never be stored in the repository, Vercel environment, browser bundle, application logs, or client storage.

## Architecture and Data Flow

The existing `generate-recipes` Supabase Edge Function remains the authenticated orchestration boundary:

1. Authenticate the user and validate the request.
2. Load stored allergy exclusions and dietary preferences.
3. Reserve the existing per-user generation quota.
4. Pass the normalized request to the recipe provider adapter.
5. The adapter sends a Groq Chat Completions request containing:
   - a system instruction defining safety, ingredient, and output rules;
   - the normalized ingredients, servings, optional-ingredient choice, allergies, and dietary preferences;
   - a strict JSON schema requiring exactly three recipes.
6. Extract and parse the assistant message JSON.
7. Run the existing independent recipe validation, allergen checks, and retry policy.
8. Persist and return recipes only after all three candidates pass validation.

The provider adapter owns Groq request/response translation. The rest of the function continues to depend on the existing provider interface, so the provider can be replaced later without changing client or persistence contracts.

## Output Contract

Groq must return an object with a `recipes` array containing exactly three complete `GeneratedRecipe` objects. Each recipe includes title, description, servings, time, ingredients with availability classification and quantities, ordered steps, estimated nutrition provenance, and complete allergen-composition metadata.

Strict structured output reduces malformed responses, but the app does not trust it by itself. Existing server validation remains authoritative. Invalid or unsafe responses are retried within the existing bounded retry count and are never partially persisted.

## Errors and Limits

- Missing provider configuration, network failures, timeouts, or Groq 5xx responses map to `PROVIDER_UNAVAILABLE`.
- Groq HTTP 429 maps to `RATE_LIMITED`.
- Malformed envelopes, missing message content, or invalid JSON map to provider invalid output and enter the existing bounded retry path.
- Response bodies remain size-bounded and requests remain deadline-bounded.
- Provider error bodies, credentials, and internal details are never returned to the client.

The client keeps its existing stable user-facing error states. Free-tier exhaustion may temporarily prevent recipe generation until Groq's quota resets.

## Testing

Provider-adapter tests will verify:

- the exact Groq endpoint, bearer authentication, model, messages, and strict JSON-schema request;
- successful extraction and parsing of `choices[0].message.content`;
- rejection of missing, malformed, oversized, and invalid content;
- stable handling of 429, other non-success responses, timeouts, and aborted bodies;
- no credentials or provider details escape through public errors.

Existing generation tests will continue to verify authentication, quota reservation, allergen enforcement, three-candidate validation, retry bounds, and all-or-nothing persistence. Deployment verification will invoke the hosted flow with a real signed-in test account and confirm that three recipe cards render.

## Deployment

1. Deploy the updated `generate-recipes` Edge Function.
2. The user creates a Groq project API key and enters it directly into Supabase's Edge Function secrets UI; it is never sent through chat.
3. Set the non-secret endpoint and model values as Supabase secrets/configuration.
4. Confirm only secret names and digests through the CLI.
5. Run a production recipe-generation journey and remove any temporary test data.

## Out of Scope

- Paid-provider fallback or automatic provider switching
- Photo recognition provider configuration
- Nutrition database/provider configuration
- Changes to UI layout or recipe editing
- Guarantees that Groq's free tier remains available indefinitely
