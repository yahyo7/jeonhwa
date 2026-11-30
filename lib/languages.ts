// User-side languages. The phone call itself is always Korean (ko-KR).
// Demo scope: English only for now; uz/ru stay wired so they can be switched on later.

export const USER_LANGUAGES = {
  en: { label: "English", flag: "🇺🇸", translateTo: "natural English" },
  uz: { label: "Oʻzbekcha", flag: "🇺🇿", translateTo: "natural Uzbek (Latin script)" },
  ru: { label: "Русский", flag: "🇷🇺", translateTo: "natural Russian" },
} as const;

export type UserLanguage = keyof typeof USER_LANGUAGES;

export function demoUserLanguage(): UserLanguage {
  const v = process.env.DEMO_USER_LANGUAGE?.trim() ?? "en";
  return v in USER_LANGUAGES ? (v as UserLanguage) : "en";
}
