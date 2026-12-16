-- Migration: a pool of Kernel API keys managed from Settings.
-- The app uses the first enabled key that still has credit, in the order added,
-- and moves to the next one by itself when a key runs out or is rejected.
-- Server-only: RLS on with no policies, so only the service role can read it.

CREATE TABLE IF NOT EXISTS public.kernel_api_keys (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label            text,
  api_key          text NOT NULL UNIQUE,
  enabled          boolean NOT NULL DEFAULT true,
  -- unknown | active | exhausted | invalid
  status           text NOT NULL DEFAULT 'unknown',
  remaining_usd    numeric,
  allowance_usd    numeric,
  gross_spend_usd  numeric,
  checked_at       timestamptz,
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.kernel_api_keys ENABLE ROW LEVEL SECURITY;
