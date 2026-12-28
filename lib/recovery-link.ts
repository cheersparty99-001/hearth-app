// Only the request number reaches Expo Router. Keep the code out of navigation state.
let pending: { id: string; code: string } | undefined;
let sequence = 0;

export function redirectSystemPath({ path }: { path: string }) {
  const match = /^(?:hearth:\/\/\/?|exp:\/\/[^/]+\/--\/|\/)reset-password\/?(?:[?#]|$)/i.exec(path);
  if (!match) return path;

  const query = path.split("#")[0].split("?")[1] ?? "";
  const codes = query.split("&").filter(param => param.startsWith("code="));
  const id = String(++sequence);
  const code = codes.length === 1 && !/(^|&)error(?:_code)?=/.test(query)
    ? codes[0].slice(5)
    : "";
  pending = { id, code: /^[a-zA-Z0-9_-]{1,256}$/.test(code) ? code : "" };
  return `/reset-password?request=${id}`;
}

export function takeRecoveryCode(id: string) {
  if (!pending || pending.id !== id) return "";
  const code = pending.code;
  pending = undefined;
  return code;
}
