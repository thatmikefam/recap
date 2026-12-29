// Fake AI responses for local testing (`npm run dev` sets MOCK_AI=1). Never used in production.

const LINES = [
  "Thanks for making time, I wanted to walk through the Harbor Street Bakery numbers before Friday.",
  "Sure, where did the holiday promo land?",
  "Foot traffic was up about eighteen percent over the first two weekends in December.",
  "That's better than I expected. Was most of it from the Instagram posts or the flyers?",
  "Mostly Instagram, the reel of the rye loaf did close to forty thousand views.",
  "Okay, then let's put more of the January budget behind short video.",
  "Agreed. I'll draft three reel concepts and send them over by Monday.",
  "Can you also pull the Google reviews from the last month so we can quote a few?",
  "Yes, I'll grab those and put them in the shared folder.",
  "One concern, the owner wants to keep costs under five hundred a month.",
  "That's fine, we can stay under that if we shoot everything on the phone.",
  "Great, let's check in again next Thursday at ten.",
];

export function mockWhisper(seconds: number) {
  const out = [];
  const step = 7;
  for (let t = 0, i = 0; t < Math.max(seconds, step); t += step, i++) {
    out.push({ start: t, end: Math.min(t + step - 0.4, Math.max(seconds, step)), text: LINES[i % LINES.length] });
  }
  return out;
}

export function mockDeepgram(seconds: number) {
  return mockWhisper(seconds).map((s, i) => ({ ...s, speaker: i % 2 }));
}

export function mockLLM(system: string, user: string): string {
  if (system.includes("label who is talking")) {
    const n = user.split("\n").filter(Boolean).length;
    const lines = ["NAMES: A=Alex; B=?"];
    for (let i = 0; i < n; i++) lines.push(`${i} ${i % 2 ? "B" : "A"}`);
    return lines.join("\n");
  }
  if (system.includes("extract action items")) {
    return "- Draft three reel concepts | Alex | Monday | 0:42\n- Pull last month's Google reviews into the shared folder | Alex | | 0:56";
  }
  return `TITLE: Harbor Street Bakery holiday results and January plan
---SUMMARY---
## Overview
Reviewed the Harbor Street Bakery holiday promo. Foot traffic rose about 18% over the first two December weekends, driven mostly by Instagram. January budget shifts toward short video while staying under $500 a month.
## Key points
- The rye loaf reel reached close to 40,000 views.
- Instagram outperformed flyers for driving visits.
- The owner wants monthly spend under $500.
## Decisions
- Put more of the January budget behind short video, shot on a phone.
---ACTIONS---
- Draft three reel concepts | Alex | Monday | 0:42
- Pull last month's Google reviews into the shared folder | Alex | | 0:56
- Check in again | | Next Thursday 10am | 1:17`;
}
