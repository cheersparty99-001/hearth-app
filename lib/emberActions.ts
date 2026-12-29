export type EmberMode = "listen" | "reflect" | "relax";

// Match explicit requests, not the emotions or events a person is describing.
export function detectMode(text: string): EmberMode | undefined {
  const value = text.normalize("NFKC").toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ");
  const listen = /只想(?:聊|说|說|倾诉|傾訴|有人听|有人聽|你听|你聽)|[听聽]我[说說]|(?:先别|先別|不要|不用|别|別)(?:给|給)?(?:我)?(?:建议|建議|支招|教我)|\b(?:just listen|hear me out|no advice|(?:don't|do not) (?:want advice|give me advice|offer advice|tell me what to do)|(?:just|only) (?:want to |need to )?(?:talk|vent|be heard))\b/;
  if (listen.test(value)) return "listen";

  const reflect = /(?:帮|幫)我(?:理清|理一理|理一下|梳理|整理思绪|整理思緒|想清楚|想明白)|\bhelp me (?:reflect|make sense of|sort (?:this|it|things|my thoughts) out|think (?:this|it|things) through|understand how i feel)\b/;
  if (reflect.test(value)) return "reflect";

  if (/(?:不想|不需要|别|別)(?:帮我|幫我)?(?:放松|放鬆|冷静|冷靜|安静|安靜)/.test(value)) return undefined;
  const relax = /(?:想|需要|帮我|幫我)(?:静|靜|安静|安靜|放松|放鬆|冷静|冷靜|平静|平靜)|\b(?:help me|i (?:want|need) to|i'd like to|let me) (?:relax|unwind|calm down|wind down|settle down)\b/;
  if (relax.test(value)) return "relax";
  return undefined;
}

export function isClosing(text: string): boolean {
  const value = text.normalize("NFKC").toLowerCase().replace(/’/g, "'").trim();
  // A quoted ending or a request to stop a single activity should not end the chat.
  const words = value
    .replace(/^(?:好(?:的|了)?|谢谢|謝謝|thanks|thank you)[,.!。\s]*/, "")
    .replace(/[,!.。\s]+(?:谢谢|謝謝|晚安|thanks|thank you|good ?night|bye)[.。!\s]*$/, "")
    .replace(/[.。!\s]+$/, "");
  const chinese = /^(?:(?:今天|今晚|这次|這次|我们|我們)?(?:就先|先|就)?(?:聊)?到(?:这里|這裡|这儿|這兒|这|這)|(?:今天|今晚|这次|這次)?(?:就先|先|就)(?:这样|這樣)|先?不聊了|结束对话|結束對話|下次再聊|明天再聊|晚安|再见|再見)(?:吧|了|好)?$/;
  const english = /^(?:let's (?:stop|wrap up|end (?:this|the) conversation|leave it here|call it a day)|that's (?:all|enough|it)(?: for (?:today|now|tonight))?|i'm done(?: for (?:today|now|tonight))?|(?:stop|end) (?:this |the )?(?:chat|conversation)|good ?night|goodbye|bye|talk later)$/;
  return chinese.test(words) || english.test(words);
}

export function nextTrack(
  tracks: readonly { id: number; durationSeconds: number }[],
  excluded: readonly number[],
  limit: number,
): number | undefined {
  return tracks.find(track =>
    !excluded.includes(track.id) &&
    Number.isFinite(track.durationSeconds) &&
    track.durationSeconds > 0 &&
    track.durationSeconds <= limit
  )?.id;
}
