// ============================================================
// Platform AI key — the SaaS operator's own OpenAI / Anthropic key that
// customers can use instead of bringing their own ("built-in AI").
//
// Usage on the platform key is metered per account against the plan's
// aiRepliesPerMonth limit (src/config/plans.ts). Bring-your-own-key
// accounts are not metered — they pay their provider directly.
//
// Env (server-only, never NEXT_PUBLIC):
//   PLATFORM_OPENAI_API_KEY      enables built-in AI on OpenAI
//   PLATFORM_OPENAI_MODEL        default gpt-5.4-mini (the app's OpenAI default)
//   PLATFORM_ANTHROPIC_API_KEY   enables built-in AI on Anthropic
//   PLATFORM_ANTHROPIC_MODEL     default claude-haiku-4-5-20251001
// The customer cannot pick the model on the platform key — the operator
// controls cost.
// ============================================================

import { AI_PROVIDER_DEFAULT_MODEL } from './defaults';
import type { AiProvider } from './types';

export type PlatformAiProvider = 'openai' | 'anthropic';

export function isPlatformProvider(p: AiProvider): p is PlatformAiProvider {
  return p === 'openai' || p === 'anthropic';
}

export function platformAiKey(provider: AiProvider): string | null {
  if (provider === 'openai')
    return process.env.PLATFORM_OPENAI_API_KEY?.trim() || null;
  if (provider === 'anthropic')
    return process.env.PLATFORM_ANTHROPIC_API_KEY?.trim() || null;
  return null;
}

export function platformAiModel(provider: PlatformAiProvider): string {
  if (provider === 'openai') {
    return (
      process.env.PLATFORM_OPENAI_MODEL?.trim() ||
      AI_PROVIDER_DEFAULT_MODEL.openai
    );
  }
  return (
    process.env.PLATFORM_ANTHROPIC_MODEL?.trim() ||
    AI_PROVIDER_DEFAULT_MODEL.anthropic
  );
}

export function platformAiAvailability(): {
  openai: boolean;
  anthropic: boolean;
} {
  return {
    openai: !!platformAiKey('openai'),
    anthropic: !!platformAiKey('anthropic'),
  };
}
