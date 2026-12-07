import { z } from "zod";

export const DEFAULT_PUSH_PREFERENCES = {
  needsHuman: true,
  handedOff: true,
  pausedReply: true,
  newLead: false,
} as const;

export const pushPreferencesSchema = z.object({
  needsHuman: z.boolean().default(DEFAULT_PUSH_PREFERENCES.needsHuman),
  handedOff: z.boolean().default(DEFAULT_PUSH_PREFERENCES.handedOff),
  pausedReply: z.boolean().default(DEFAULT_PUSH_PREFERENCES.pausedReply),
  newLead: z.boolean().default(DEFAULT_PUSH_PREFERENCES.newLead),
});

export const pushPreferencesPatchSchema = z
  .object({
    needsHuman: z.boolean().optional(),
    handedOff: z.boolean().optional(),
    pausedReply: z.boolean().optional(),
    newLead: z.boolean().optional(),
  })
  .strict();

export type PushPreferences = z.infer<typeof pushPreferencesSchema>;
export type PushPreferencesPatch = z.infer<typeof pushPreferencesPatchSchema>;

/** Parses stored operator preferences, falling back to defaults when unset or partially written. */
export function parsePushPreferences(raw: unknown): PushPreferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PUSH_PREFERENCES };
  const parsed = pushPreferencesSchema.safeParse(raw);
  return parsed.success ? parsed.data : { ...DEFAULT_PUSH_PREFERENCES };
}
