import { mentionsSelfHarm } from "./crisis";
import { nextTrack } from "./emberActions";

type MusicTrack = { id: number; durationSeconds: number };

const themes = [
  {
    trackId: 1,
    match: /睡不着|睡不著|睡不下|无法入睡|無法入睡|失眠|入睡|睡前|想睡|想休息|睡不好|难眠|難眠|\b(sleepless|insomnia|bedtime|fall asleep|can't sleep|cannot sleep|can't get to sleep|can't get any sleep|trouble sleeping|need sleep|sleep better|wind down for bed)\b/,
    reason: "A quiet track for winding down before bed.",
    chinese: "这首曲子适合睡前听，让一天慢慢收尾。",
  },
  {
    trackId: 9,
    match: /生气|生氣|愤怒|憤怒|怒火|气得|氣得|\b(angry|anger|furious|upset with|so mad)\b/,
    reason: "A piece about giving anger room to soften.",
    chinese: "这首曲子的主题是给愤怒一点空间。",
  },
  {
    trackId: 8,
    match: /委屈|被误解|被誤解|不被理解|\b(misunderstood|unheard|feel invisible|feel unseen)\b/,
    reason: "A piece about feeling seen when words fall short.",
    chinese: "这首曲子的主题是被看见、被理解。",
  },
  {
    trackId: 10,
    match: /自责|自責|怪自己|责怪自己|責怪自己|\b(blame myself|my fault|self-blame|feel guilty|guilt)\b/,
    reason: "A piece about gently setting down self-blame.",
    chinese: "这首曲子的主题是慢慢放下自责。",
  },
  {
    trackId: 19,
    match: /孤独|孤獨|孤单|孤單|寂寞|\b(lonely|loneliness|feel alone|feeling alone)\b/,
    reason: "A piece about connection for a lonely moment.",
    chinese: "这首曲子的主题是陪伴，适合此刻想有人在身边的你。",
  },
  {
    trackId: 4,
    match: /[压壓]力[好很太]?大|[压壓]力[很太]?重|好累|心累|放下今天|\b(stressed|overwhelmed|burned out|burnt out|under pressure|rough day|long day|exhausted|wind down)\b/,
    reason: "A chance to put the day aside for a few minutes.",
    chinese: "这首曲子适合在忙碌过后听，给自己几分钟休息。",
  },
  {
    trackId: 3,
    match: /难过|難過|伤心|傷心|想哭|\b(sad|heartbroken|feel down|feeling down|feel like crying)\b/,
    reason: "A piece about making space for what you feel.",
    chinese: "这首曲子的主题是允许自己的感受存在。",
  },
  {
    trackId: 2,
    match: /焦虑|焦慮|紧张|緊張|放松的|放鬆的|想放松|想放鬆|放松一下|放鬆一下|冷静一下|冷靜一下|静下来|靜下來|\b(anxious|on edge|nervous|calm down|relax|find calm|unwind)\b/,
    reason: "A quiet piece for a moment to yourself.",
    chinese: "这首曲子适合想安静一会儿的时候听。",
  },
];

const musicRequest = /(?:想听|想聽|听点|聽點|听一首|聽一首|听一段|聽一段|听首|聽首|推荐|推薦|来首|來首|来点|來點|放点|放點|播放|放一首|放一段|给我|給我).{0,12}(?:音乐|音樂|曲子|歌|冥想曲)|\b(?:recommend|suggest|want|need|give me|pick|put on|please play|can you play|could you play|^play|^find|^listen to)\b.{0,40}\b(?:music|song|track|tune|instrumental)\b|^(?:music|a song|音乐|音樂|纯音乐|純音樂)[?？!！.]?$/;
const refusal = /(?:不想|不要|不|不用|别|別|不需要|讨厌|討厭|拒绝|拒絕)(?:听|聽|放|推荐|推薦|播放|音乐|音樂)|不用了|先不用|不需要了|只想聊|只想说|只想說|只想倾诉|只想傾訴|只想有人听|只想有人聽|只想你听|只想你聽|想静静|想靜靜|\b(no thanks|no thank you|no music|no songs?|no tracks?|skip music|just (?:want to )?(?:talk|vent|chat|listen to me)|only (?:want to )?(?:talk|vent|chat)|(?:don't|do not|doesn't|not|never|stop|avoid|dislike|hate)\b.{0,28}\b(?:music|songs?|tracks?|play|suggest|recommend))\b/;
const crisis = /紧急情况|緊急情況|我有危险|我有危險|不安全|有生命危险|有生命危險|想结束一切|想結束一切|撑不下去|撐不下去|\b(in danger|emergency|crisis|not safe|unsafe|can't go on|end it all|overdose)\b/;

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ").trim();
}

// A denied feeling should not be treated as a request for support in either turn.
const deniedFeeling = /\b(?:not|never|no longer|don't|do not) (?:feel(?:ing)? )?(?:angry|anxious|sad|lonely|stressed|overwhelmed|nervous)\b|(?:不|没有|沒有)(?:觉得|覺得|感到|感觉|感覺)?(?:生气|生氣|焦虑|焦慮|难过|難過|孤独|孤獨|紧张|緊張)/;

export function isMusicCrisis(text: string) {
  return mentionsSelfHarm(text) || crisis.test(normalize(text));
}

export function isMusicRequest(text: string) {
  const normalized = normalize(text);
  return !blocked(normalized) && musicRequest.test(normalized);
}

export function isMusicRefusal(text: string) {
  return refusal.test(normalize(text));
}

function blocked(text: string) {
  return isMusicCrisis(text) || isMusicRefusal(text);
}

export function musicTimeLimit(value: string) {
  const text = normalize(value);
  const minutes = text.match(/(\d+(?:\.\d+)?)\s*-?\s*(?:分钟|分鐘|min(?:ute)?s?\b)/);
  if (minutes) return Number(minutes[1]) * 60;

  const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const english = text.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)[ -]+minutes?\b/);
  if (english) return (words.indexOf(english[1]) + 1) * 60;
  const chinese = text.replace(/[两兩]/g, "二").match(/([一二三四五六七八九十])\s*(?:分钟|分鐘)/);
  if (chinese) return ("一二三四五六七八九十".indexOf(chinese[1]) + 1) * 60;
  return /\b(a minute|a couple of minutes)\b/.test(text) ? 120 : Infinity;
}

export function recommendMusic(
  text: string,
  previousUserText: string | undefined,
  tracks: readonly MusicTrack[],
  excluded: readonly number[] = [],
): { trackId: number; reason: string; limit: number } | undefined {
  const current = normalize(text);
  const previous = normalize(previousUserText ?? "");
  if (!current || blocked(current) || blocked(previous) || deniedFeeling.test(current)) return undefined;
  const requested = musicRequest.test(current);
  let theme = themes.find(item => item.match.test(current));
  let limit = musicTimeLimit(current);
  if (!theme && requested && previous) {
    if (limit === Infinity) limit = musicTimeLimit(previous);
    if (!deniedFeeling.test(previous)) {
      theme = themes.find(item => item.match.test(previous));
    }
  }
  if (!theme && !requested) return undefined;

  const chinese = /[\u3400-\u9fff]/.test(current);
  const preferred = theme && tracks.find(track => track.id === theme.trackId);
  if (theme && preferred && nextTrack([preferred], excluded, limit) !== undefined) {
    return { trackId: theme.trackId, reason: chinese ? theme.chinese : theme.reason, limit };
  }

  // Prefer neutral alternatives before offering other tracks within the available time.
  const neutral = [5, 12].flatMap(id => tracks.filter(track => track.id === id));
  const trackId = nextTrack(neutral, excluded, limit) ?? nextTrack(tracks, excluded, limit);
  if (trackId === undefined) return undefined;
  return {
    trackId,
    limit,
    reason: chinese ? "给自己留几分钟，安静地听一首纯音乐。" : "A few minutes of instrumental music just for you.",
  };
}
