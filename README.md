# Recap

A private AI notetaker you run on your own Cloudflare account. Built with Claude Code by [Michael Famiglietti](https://mikedoesmarketing.com).

Record or upload a conversation and get back:

- a transcript with speakers you can rename, merge and reassign
- a summary in the style you pick (general, client call, interview, 1:1, brainstorm, lecture)
- action items with owners and due dates

All of it is editable, and one tap copies the summary, the transcript or both for Claude or anywhere else.

It runs on your own Cloudflare account. No API keys: transcription (Whisper or Deepgram) and summaries (gpt-oss-120b) run on Cloudflare Workers AI. It's password-locked and only you can get in.

## Set it up (about 5 minutes)

You need Node.js 20 or newer and your Cloudflare account.

```bash
git clone https://github.com/thatmikefam/recap.git
cd recap
npm install
npm run setup
```

`setup` signs you in to Cloudflare (a browser window opens), creates the database, deploys, and asks for the password you want. At the end it prints your link, something like `https://recap.<you>.workers.dev`.

### Install it as an app

- **Mac, Chrome or Edge:** open the link, sign in, click **Install** in the address bar (or **Install app** at the bottom of the sidebar).
- **Mac, Safari:** File, then Add to Dock.
- **iPhone:** open the link in Safari, tap Share, then Add to Home Screen.

You stay signed in for 60 days on each device.

## Share from Voice Memos (iPhone)

iPhone only lets App Store apps sit in the share sheet, so a Shortcut carries the memo to Recap and it's processed in the cloud. You don't need to open Recap.

1. On your Mac: `npm run share-setup`. It turns on cloud audio storage (R2) and a processing queue, then redeploys.
2. In Recap, tap **Share from Voice Memos** at the bottom of the list. Follow the steps there to build the Shortcut. It has the address and key, each with a Copy button.
3. In Voice Memos: open a memo, tap Share, then Recap.

Shared memos use Deepgram while today's free allowance covers them, then Whisper. Bonus: recordings now play back on every device.

## What it costs

Cloudflare gives every account 10,000 free AI units ("neurons") a day, reset at 00:00 UTC (7pm Eastern).

| Engine | Free per day | After that (Workers Paid) |
| --- | --- | --- |
| Whisper | about 3 hours of audio | about $0.03 per hour |
| Deepgram | about 20 minutes | about $0.31 per hour |
| Summary | included in the numbers above | pennies |

**Auto, free first** (the default) uses Deepgram while today's allowance covers the recording, then Whisper. The upload screen shows the engine and any cost before you start. The sidebar shows what's left today. These are estimates: the Workers AI page in your Cloudflare dashboard has the exact meter.

## Good to know

- **Keep Recap open while it processes.** The page does the work: it cuts the audio into pieces at quiet moments and sends them off. If you close it halfway, open the recording and press **Try again** on the device that made it.
- **Recording on your phone:** keep the screen on and Recap in front. iPhone stops the mic when the screen locks. For long in-person meetings, record with Voice Memos and use **Upload**.
- **Speakers:** Deepgram labels them from the voices. Whisper can't hear voices apart, so the AI guesses from the conversation. Rename and fix speakers in the Transcript tab. "This line and the rest of the turn" fixes a whole run at once.
- **Names it keeps getting wrong:** add them to "Names and words to get right," or use **Find and replace**. That also updates the summary and action items.
- **Audio playback** works on the device that recorded or uploaded it. To play recordings on every device, turn on R2 (below).

## Optional

**Cloud audio (play on every device).** R2 is free up to 10 GB but asks for a card on file.

```bash
npx wrangler r2 bucket create recap-audio
```

Then uncomment the `r2_buckets` line at the bottom of `wrangler.jsonc` and run `npm run deploy`.

**Change the summary model.** Set `LLM_MODEL` in `wrangler.jsonc` to any Workers AI text model, then `npm run deploy`.

**Change your password.** `npx wrangler secret put APP_PASSWORD`. This signs out every device.

**Second lock.** Cloudflare Zero Trust, then Access, then add an application for your workers.dev URL with your email. Free for one person.

## Working on it

```bash
npm run db:local   # once
npm run dev        # http://localhost:8787, password "dev", fake AI so it costs nothing
npm run deploy     # ship changes
```

| Path | What's there |
| --- | --- |
| `worker/index.ts` | API: sign-in, recordings in D1, transcription, AI steps |
| `worker/prompts.ts` | Summary styles, action item and speaker prompts |
| `src/lib/audio.ts` | Recording, decoding and splitting audio on the device |
| `src/lib/process.ts` | The pipeline from audio to finished notes |
| `src/components/` | Screens |
| `shared/types.ts` | Data shapes, prices, summary styles |

Summary styles adapted from [Meetily](https://github.com/Zackriya-Solutions/meetily) (MIT).

## License

MIT
