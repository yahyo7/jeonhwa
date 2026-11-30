import { Suspense } from "react";
import { IntakeApp } from "./_components/intake-app";

// Cache Components: request-time data (searchParams, env read per request) must sit
// inside <Suspense> so the shell can still prerender.
export default function Home(props: PageProps<"/">) {
  return (
    <Suspense fallback={null}>
      <HomeContent {...props} />
    </Suspense>
  );
}

async function HomeContent({ searchParams }: PageProps<"/">) {
  const q = await searchParams;
  const id = typeof q.call === "string" ? q.call : null;
  const biz = typeof q.biz === "string" ? q.biz : "";
  return (
    <IntakeApp
      testerMode={Boolean(process.env.TESTER_PASSCODE?.trim())}
      initialCall={id ? { id, business: biz } : null}
    />
  );
}
