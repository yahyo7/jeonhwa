// Read-only: is outbound calling unlocked? Prints status fields only (no business/PII details).
//   pnpm kyb
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { speko } from "../lib/speko/client";

async function main() {
  const k = await speko().phoneNumbers.getKyb();
  const s = k.submission;
  console.log(
    JSON.stringify(
      {
        status: k.status,
        complianceAccess: k.complianceAccess,
        attestationRequired: k.attestationRequired,
        submission: s && {
          status: s.status,
          attestationAccepted: s.attestationAccepted,
          attestationVersion: s.attestationVersion,
          hasDeclaration: !!s.declaration,
          submittedAt: s.submittedAt,
          attestedAt: s.attestedAt,
          reviewedAt: s.reviewedAt,
          rejectionReason: s.rejectionReason,
          accessHoldReason: s.accessHoldReason,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
