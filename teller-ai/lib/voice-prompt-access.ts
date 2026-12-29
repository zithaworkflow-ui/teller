import { getPlanKey, type PlanKey } from "@/lib/plans";

export const VOICE_PROMPT_MANAGER_EMAIL = "orticalinkworkflow@gmail.com";

export function isVoicePromptManager(
  email: string | null | undefined,
  emailVerified = false,
) {
  return emailVerified && email?.trim().toLowerCase() === VOICE_PROMPT_MANAGER_EMAIL;
}

export function getVoicePromptManagerPlanKey(
  planKey: unknown,
  email: string | null | undefined,
  emailVerified: boolean | undefined,
): PlanKey {
  if (isVoicePromptManager(email, emailVerified)) return "business-monthly";
  return getPlanKey(planKey) || "free";
}
