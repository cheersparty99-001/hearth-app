// Local prompts supplement the persistent emergency guidance.
export function mentionsSelfHarm(text: string): boolean {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
  return /\b(suicid(?:e|al)|self[- ]harm|(?:kill|hurt|harm|cut) myself|end my life|want to die|don['’]?t want to live)\b/.test(normalized)
    || /自杀|自殺|自残|自殘|想死|不想活|结束生命|結束生命|伤害自己|傷害自己/.test(normalized)
    || /\b(bunuh diri|mencederakan diri|nak mati)\b/.test(normalized);
}

export function mentionsCrisis(text: string): boolean {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ");
  return mentionsSelfHarm(normalized) ||
    /紧急情况|緊急情況|我有危险|我有危險|不安全|有生命危险|有生命危險|想结束一切|想結束一切|撑不下去|撐不下去|\b(in danger|emergency|crisis|not safe|unsafe|can't go on|end it all|overdose)\b/.test(normalized);
}
