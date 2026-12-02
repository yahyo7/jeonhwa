# Jeonhwa 전화 — call Korea in English

**Foreigners in Korea dread phone calls.** You tell Jeonhwa what you need in English,
an AI agent built on [Speko](https://speko.com) calls the Korean clinic, restaurant or salon **in Korean**,
and you watch the call live with English subtitles, then get the result read back to you.

![A real call: the clinic answers in Korean, English subtitles appear underneath, and it ends booked](docs/demo.gif)

**Try it:** https://jeonhwa-production.up.railway.app (calls need a demo passcode — ask the developer).

## What it does

1. **Speak (or type) in English** — "Book a dentist checkup Thursday morning, I'm Yahyo."
2. **Confirm** — a task card (business, date, times) and a spoken confirmation.
3. **The agent calls in Korean** — it says it's an AI up front, proposes a time, repeats the booking back,
   and asks what to bring.
4. **Live bilingual subtitles** — every Korean line with English underneath, as it's spoken.
5. **Result** — "Booked · Thu, Dec 3 · 10:00 AM · Bring your ID", spoken in English.
6. **Routed by Speko** — a card for every step shows which provider/model Speko picked
   (English speech → Azure / Soniox, Korean voice → Cartesia, reasoning → DeepSeek / Claude…).

## How it works

```mermaid
flowchart LR
  U([User · English]) -->|voice, 16 kHz WAV| I["/api/intake"]
  subgraph Router["Speko Router (auto routing)"]
    STT[STT · en]
    LLM[LLM · task JSON]
    TTS[TTS · en]
    TR[LLM · ko→en subtitles]
  end
  I --> STT --> LLM --> TTS
  I -->|task card + route cards| U
  U -->|Call now · taskId| C["/api/call"]
  C -->|voice.dial · allowlist guard| A["Speko phone agent · ko-KR"]
  A <-->|PSTN, Korean| B([Korean business])
  A -->|sessions.stream turns| R[call-runner]
  R --> TR
  R -->|post-call report · English fields| S[result + TTS summary]
  R -->|SSE /api/events| U
  R -->|call log + recording| P["/replay/:id"]
```

- **Phone agent**: a Speko agent (`ko-KR`, `optimizeFor: latency`) with a Korean system prompt
  ([prompts/agent-system-prompt-ko.md](prompts/agent-system-prompt-ko.md)). Call-specific facts arrive as
  template variables; dates and times are formatted **in code** ("12월 3일 목요일 오전 10시"), never by a model.
- **Live subtitles**: `speko.sessions.stream()` pushes each turn as it lands; each Korean line is translated
  in parallel and streamed to the browser over SSE.
- **Result card**: the agent declares post-call extraction fields (`outcome`, `confirmed_datetime`,
  `things_to_bring_en`, `summary_en`…), so Speko's own report fills the card in English.
- **Replay**: `/replay/<sessionId>` plays the recording with time-synced subtitles (offset measured per call),
  skips silences, and has a 9:16 layout for video.

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind 4 · `@spekoai/sdk` (server only) · Speko Router over `fetch` ·
zod · in-memory store (no database) · Pretendard.

## Run it

Requirements: Node 20+, pnpm, a Speko API key with outbound calling enabled
(Speko dashboard → business declaration), and `ffmpeg` (optional, for replay sync).

```bash
pnpm install
cp .env.example .env.local      # fill SPEKO_API_KEY, TEST_PHONE, DIAL_ALLOWLIST
pnpm verify                     # models, STT, TTS, LLM, agent — no phone call
pnpm agent                      # create/patch the Korean agent from prompts/
pnpm dev                        # http://localhost:3000
```

For a phone to use the mic it needs HTTPS: `cloudflared tunnel --url http://localhost:3000`.

| Command | What it does |
|---|---|
| `pnpm verify [--dial] [--only=ko]` | End-to-end checks against Speko; `--dial` calls `TEST_PHONE` once |
| `pnpm agent` | Create or update the phone agent from the prompt file |
| `pnpm testcall normal\|full\|kakao\|hold` | Dial `TEST_PHONE`; you play the receptionist; prints transcript + result |
| `pnpm kyb` | Is outbound calling enabled for this API key's workspace? |
| `pnpm report <sessionId>` | Save a call's detail, report and events to `.data/reports/` |
| `pnpm replay <sessionId>` | Build/rebuild the replay data for `/replay/<sessionId>` |
| `pnpm record <lang>` | Record a 5 s mic clip to `fixtures/<lang>.wav` |

## Deploy

The app needs **one long-running Node process** (calls are tracked in memory, and the live subtitle stream
stays open for the whole call), so serverless hosts don't fit.

**Railway** (what the demo runs on): connect this repo; the `Dockerfile` is picked up automatically.
Then set the variables from `.env.example` (`TESTER_PASSCODE` is required in production), keep **1 replica**,
add a volume at `/app/.data` (replays, recordings, call logs) and set the health check to `/api/health`.

**Any Ubuntu VM** (e.g. Oracle Cloud Always Free): `sudo bash deploy/setup.sh` installs Node, ffmpeg and
Caddy (HTTPS on `<ip>.sslip.io`) and runs the app with systemd; `deploy/update.sh` redeploys.

## Safety

Real calls cost money and reach real people, so:

- **Nothing dials off-allowlist.** `DIAL_ALLOWLIST` (E.164) holds consenting numbers; the browser only sends a
  `taskId`, and the server looks up the number.
- **Passcode required in production** (`TESTER_PASSCODE`); `/api/intake` is rate-limited per visitor.
- **The tester enters the number to call.** Demo businesses have no real number, so whoever tries the app
  types their own phone and plays the business. The number is allowed for 1 hour, capped at `TESTER_MAX_CALLS`;
  a business only rings directly if its real number is configured (`CONTACT_*`).
- **The agent always discloses it's an AI** in its first sentence, and hangs up politely if the other side
  doesn't want to talk to one.
- Phone numbers are masked in logs; `.env.local`, call data and recordings are never committed.

## Things we learned building on Speko

- `sessions.stream()` gives live transcript turns, so live subtitles need no audio pipeline of our own.
- Answering-machine detection held the agent's first reply until its verdict (25–48 s of silence); calling
  businesses, we turn it off (`telephony.amd.mode: "disabled"`) and replies land in ~1 s.
- When a routed provider is down (`503 provider_unavailable`), retrying as a new request with
  `deny_providers` (or another objective) lets auto routing fail over.
- Router STT takes WAV/PCM, so the browser converts its recording to 16 kHz mono WAV before upload.
