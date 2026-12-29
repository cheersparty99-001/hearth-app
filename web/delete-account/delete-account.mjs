const invalidLogin = "We couldn’t verify your account. Check your sign-in details or use the help option below.";
const unavailable = "We couldn’t reach Hearth. Check your connection and try again.";
const limited = "Too many attempts. Please wait before trying again.";
const unconfirmed = "We couldn’t confirm deletion. Check whether you can still sign in before trying again.";

// Only the verified identity reaches the page. The access token stays in this closure.
export function createDeletionFlow({ project, key, render, request = fetch }) {
  let session;
  let operation;
  let deleted = false;

  async function call(path, method, signal, token, body) {
    const headers = { apikey: key };
    if (token) headers.Authorization = "Bearer " + token;
    if (method === "POST") headers["Content-Type"] = "application/json";
    if (path === "/functions/v1/delete-account") headers["x-confirm-account"] = session.id;
    const response = await request(project + path, {
      method, headers, body, signal, redirect: "error", credentials: "omit", cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    if (!response.ok) {
      if (response.status === 429) throw new Error(limited);
      if ([400, 401, 403].includes(response.status)) throw new Error(invalidLogin);
      throw new Error(unavailable);
    }
    return response.json();
  }

  function reset(message = "") {
    operation?.abort();
    operation = undefined;
    const token = session?.token;
    session = undefined;
    if (token) {
      // Best effort only. A failed sign-out must not restore the local session.
      void request(project + "/auth/v1/logout?scope=local", {
        method: "POST", headers: { apikey: key, Authorization: "Bearer " + token },
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(5000), cache: "no-store",
      }).catch(() => {});
    }
    if (!deleted) render({ step: "login", message });
  }

  async function signIn(email, password) {
    if (deleted || operation || session || !email.trim() || !password) return;
    const pending = new AbortController();
    operation = pending;
    const timer = setTimeout(() => pending.abort(), 15000);
    render({ step: "verifying", message: "Verifying your account…" });
    try {
      const login = await call("/auth/v1/token?grant_type=password", "POST", pending.signal, null,
        JSON.stringify({ email: email.trim(), password }));
      if (operation !== pending || pending.signal.aborted) throw new Error();
      if (typeof login.access_token !== "string" || !login.access_token || !login.user?.id) throw new Error();
      const user = await call("/auth/v1/user", "GET", pending.signal, login.access_token);
      if (operation !== pending || pending.signal.aborted) throw new Error();
      if (user.id !== login.user.id || !/^[\da-f-]{36}$/i.test(user.id) ||
          user.role !== "authenticated" || user.is_anonymous !== false ||
          user.email?.toLowerCase() !== email.trim().toLowerCase()) throw new Error();
      operation = undefined;
      session = { id: user.id, token: login.access_token };
      render({ step: "review", email: user.email });
    } catch (error) {
      if (operation === pending) {
        const message = error?.message === invalidLogin || error?.message === limited
          ? error.message : unavailable;
        reset(message);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async function confirm(approved) {
    if (approved !== true || !session || operation || deleted) return;
    const pending = new AbortController();
    operation = pending;
    const timer = setTimeout(() => pending.abort(), 15000);
    render({ step: "deleting", message: "Deleting your account…" });
    try {
      const result = await call("/functions/v1/delete-account", "POST", pending.signal, session.token, "{}");
      if (operation !== pending || pending.signal.aborted || result?.deleted !== true) throw new Error();
      session = undefined;
      operation = undefined;
      deleted = true;
      render({ step: "done", message: "Your Hearth account and its associated data have been deleted." });
    } catch {
      if (operation === pending) reset(unconfirmed);
    } finally {
      clearTimeout(timer);
    }
  }

  return { signIn, confirm, reset };
}

function mount() {
  const element = id => document.getElementById(id);
  const { project, key } = document.querySelector("main").dataset;
  const login = element("login");
  const review = element("review");
  const cancel = element("cancel");
  const confirm = element("delete");
  const consent = element("consent");
  const heading = element("account-heading");
  const password = element("password");
  const render = ({ step, message, email }) => {
    login.hidden = step !== "login";
    review.hidden = step !== "review";
    cancel.hidden = step !== "review" && step !== "verifying";
    element("identity").textContent = email ?? "";
    element("status").textContent = message ?? "";
    heading.textContent = step === "review" ? "Review deletion" :
      step === "done" ? "Account deleted" : "Confirm your identity";
    password.value = "";
    consent.checked = false;
    confirm.disabled = true;
    if (step === "review" || step === "done") {
      heading.tabIndex = -1;
      heading.focus();
    }
  };
  if (project === "PROJECT_ORIGIN" || key === "PUBLIC_KEY") {
    render({ step: "unavailable", message: "Account verification is unavailable on this preview." });
    return;
  }
  const flow = createDeletionFlow({ project, key, render });
  login.addEventListener("submit", event => {
    event.preventDefault();
    void flow.signIn(element("email").value, password.value);
  });
  consent.addEventListener("change", () => { confirm.disabled = !consent.checked; });
  confirm.addEventListener("click", () => { void flow.confirm(consent.checked); });
  cancel.addEventListener("click", () => flow.reset());
  window.addEventListener("pagehide", () => {
    login.reset();
    flow.reset();
  });
  flow.reset();
}

if (typeof document !== "undefined") mount();
