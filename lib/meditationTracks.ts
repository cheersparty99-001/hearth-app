import type { Track } from "./meditationPlayback";

export const TRACKS: (Track & { durationSeconds: number })[] = [
  { id: 1, title: "You Can Rest Now", day: "Day 1", durationSeconds: 410, source: require("../assets/audio/Day 1 今晚你可以休息了.m4a") },
  { id: 2, title: "Safe in This Moment", day: "Day 2", durationSeconds: 429, source: require("../assets/audio/Day 2 我是安全的.m4a") },
  { id: 3, title: "Let Your Feelings Be", day: "Day 3", durationSeconds: 453, source: require("../assets/audio/Day 3 允许情绪存在.m4a") },
  { id: 4, title: "Gently Release the Day", day: "Day 4", durationSeconds: 454, source: require("../assets/audio/Day 4 放下今天.m4a") },
  { id: 5, title: "Hold Yourself Gently", day: "Day 5", durationSeconds: 400, source: require("../assets/audio/Day 5 给自己一个拥抱.m4a") },
  { id: 6, title: "You Are Worthy of Love", day: "Day 6", durationSeconds: 431, source: require("../assets/audio/Day 6 我值得被爱.m4a") },
  { id: 7, title: "Your Safe Harbour", day: "Day 7", durationSeconds: 427, source: require("../assets/audio/Day 7 我的安全岛.m4a") },
  { id: 8, title: "Gently Seen", day: "Day 8", durationSeconds: 397, source: require("../assets/audio/Day 8 看见委屈.m4a") },
  { id: 9, title: "Letting the Anger Soften", day: "Day 9", durationSeconds: 494, source: require("../assets/audio/Day 9 释放愤怒.m4a") },
  { id: 10, title: "Softly Setting Down Blame", day: "Day 10", durationSeconds: 548, source: require("../assets/audio/Day 10 放下责备.m4a") },
  { id: 11, title: "You Are Enough", day: "Day 11", durationSeconds: 362, source: require("../assets/audio/Day 11 我不需要完美.m4a") },
  { id: 12, title: "Softly Understood", day: "Day 12", durationSeconds: 318, source: require("../assets/audio/Day 12 被理解的感觉.m4a") },
  { id: 13, title: "A Letter to Little You", day: "Day 13", durationSeconds: 386, source: require("../assets/audio/Day 13 给小时候的自己.m4a") },
  { id: 14, title: "Hope Is Finding Its Way Back", day: "Day 14", durationSeconds: 405, source: require("../assets/audio/Day 14 希望正在回来.m4a") },
  { id: 15, title: "Meeting Yourself with Kindness", day: "Day 15", durationSeconds: 431, source: require("../assets/audio/Day 15 理解而不是责怪.m4a") },
  { id: 16, title: "You Are Safe with Yourself", day: "Day 16", durationSeconds: 370, source: require("../assets/audio/Day 16 我可以保护自己.m4a") },
  { id: 17, title: "Drawing Closer, Slowly", day: "Day 17", durationSeconds: 437, source: require("../assets/audio/Day 17 慢慢靠近.m4a") },
  { id: 18, title: "You Deserve Tenderness", day: "Day 18", durationSeconds: 328, source: require("../assets/audio/Day 18 我值得被珍惜.m4a") },
  { id: 19, title: "Love Is Still Here", day: "Day 19", durationSeconds: 412, source: require("../assets/audio/Day 19 爱依然存在.m4a") },
  { id: 20, title: "The One You're Becoming", day: "Day 20", durationSeconds: 462, source: require("../assets/audio/Day 20 未来的我.m4a") },
  { id: 21, title: "Love and Freedom", day: "Day 21", durationSeconds: 478, source: require("../assets/audio/Day 21 爱与自由.m4a") },
];

export function formatTrackDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
}
