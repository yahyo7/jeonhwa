// Demo business directory. The LLM may only pick from these ids — it never invents a number.
// Real numbers live in env (CONTACT_*); until set, every business rings TEST_PHONE.

export interface Contact {
  id: string;
  nameKo: string;
  nameEn: string;
  category: string;
  area: string;
  phoneEnv: string;
}

export const CONTACTS: Contact[] = [
  {
    id: "gangnam-derm",
    nameKo: "강남피부과",
    nameEn: "Gangnam Dermatology",
    category: "dermatology clinic",
    area: "Gangnam",
    phoneEnv: "CONTACT_GANGNAM_DERM",
  },
  {
    id: "sinchon-dental",
    nameKo: "신촌연세치과",
    nameEn: "Sinchon Yonsei Dental",
    category: "dental clinic",
    area: "Sinchon",
    phoneEnv: "CONTACT_SINCHON_DENTAL",
  },
  {
    id: "hongdae-bbq",
    nameKo: "홍대숯불갈비",
    nameEn: "Hongdae Charcoal BBQ",
    category: "Korean BBQ restaurant",
    area: "Hongdae",
    phoneEnv: "CONTACT_HONGDAE_BBQ",
  },
  {
    id: "mapo-hair",
    nameKo: "마포헤어",
    nameEn: "Mapo Hair",
    category: "hair salon",
    area: "Mapo",
    phoneEnv: "CONTACT_MAPO_HAIR",
  },
];

export const CONTACT_IDS = CONTACTS.map((c) => c.id) as [string, ...string[]];

export function getContact(id: string): Contact | undefined {
  return CONTACTS.find((c) => c.id === id);
}

/** Server-only: the number to dial for a business (falls back to TEST_PHONE for the demo). */
export function contactPhone(c: Contact): string | undefined {
  return process.env[c.phoneEnv]?.trim() || process.env.TEST_PHONE?.trim() || undefined;
}
