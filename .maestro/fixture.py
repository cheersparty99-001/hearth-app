"""Local-only, one-account simulator fixture. Run with --verify after Maestro."""
import json
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen
from uuid import uuid4

HOST, PORT = "127.0.0.1", 48133
EMAIL = "hearth-qa-00000000000000000000000000000001@example.com"
FORM_TEXT = "fixtureplaceholderonly"
USER = str(uuid4())
SESSION = uuid4().hex
REPLY = "Take a moment to notice what feels most important today."
tables = {name: [] for name in ("profiles", "crossroads_answers", "insights", "user_memory", "chat_messages")}
steps = set()
required = {"login", "survey", "reply", "saved", "survey_read", "chat_read", "deleted", "logout"}


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, data, status=200, count=None):
        payload = data.encode() if isinstance(data, str) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/plain" if isinstance(data, str) else "application/json")
        if count is not None:
            self.send_header("Content-Range", f"*/{count}")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/verify":
            remaining = sum(map(len, tables.values()))
            return self.respond({"completed": sorted(steps), "missing": sorted(required - steps),
                                 "remaining": remaining, "passed": steps == required and remaining == 0})
        if not self.authorized() or "deleted" in steps:
            return self.respond({}, 401)
        table = url.path.removeprefix("/rest/v1/")
        query = parse_qs(url.query)
        owner = "id" if table == "profiles" else "user_id"
        if table not in tables or query.get(owner) != [f"eq.{USER}"]:
            return self.respond({}, 400)
        # Read only the latest rows requested by the app, in its requested order.
        rows = tables[table][:]
        if query.get("order", [""])[0].startswith("created_at.desc"):
            rows.reverse()
        if query.get("limit"):
            rows = rows[:int(query["limit"][0])]
        if query.get("role") == ["eq.assistant"]:
            rows = [row for row in rows if row["role"] == "assistant"]
        if self.command == "GET" and "saved" in steps:
            if table == "insights" and rows:
                steps.add("survey_read")
            if table == "chat_messages" and len(rows) == 2:
                steps.add("chat_read")
        self.respond(rows, count=len(rows))

    do_HEAD = do_GET

    def authorized(self):
        return "login" in steps and self.headers.get("Authorization") == f"Bearer {SESSION}"

    def do_POST(self):
        url = urlsplit(self.path)
        length = int(self.headers.get("Content-Length", 0))
        if length > 65536:
            return self.respond({}, 413)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            return self.respond({}, 400)
        if not isinstance(body, dict):
            return self.respond({}, 400)
        if url.path == "/auth/v1/token" and url.query == "grant_type=password":
            if steps or body.get("email") != EMAIL or body.get("password") != FORM_TEXT:
                return self.respond({"message": "Invalid fixture sign-in"}, 400)
            steps.add("login")
            return self.respond({"access_token": SESSION, "token_type": "bearer", "expires_in": 3600,
                                 "refresh_token": uuid4().hex, "user": {"id": USER, "email": EMAIL}})
        if not self.authorized():
            return self.respond({}, 401)
        if url.path == "/auth/v1/logout" and "deleted" in steps:
            steps.add("logout")
            return self.respond({})
        if "deleted" in steps:
            return self.respond({}, 401)
        if url.path == "/rest/v1/rpc/save_journey":
            return self.save_journey(body)
        if url.path == "/rest/v1/chat_messages":
            return self.save_message(body)
        if url.path == "/functions/v1/ember-chat":
            history = body.get("messages")
            if (body.get("type") != "chat" or len(tables["chat_messages"]) != 1 or
                    history != [{"role": "user", "content": tables["chat_messages"][0]["content"]}]):
                return self.respond({}, 400)
            steps.add("reply")
            return self.respond(REPLY)
        if url.path == "/functions/v1/delete-account" and self.headers.get("x-confirm-account") == USER:
            for table in tables.values():
                table.clear()
            steps.add("deleted")
            return self.respond({"deleted": True})
        self.respond({}, 400)

    def save_journey(self, body):
        choices = body.get("p_choices")
        if (body.get("p_user_id") != USER or not body.get("p_submission_id") or
                choices != "a" * 15 or body.get("p_title") != "The Overloaded Achiever" or
                not all(body.get("p_" + key) for key in ("body", "growth", "strengths")) or
                "survey" in steps):
            return self.respond({}, 400)
        tables["crossroads_answers"] = [{"question_id": i, "choice": c} for i, c in enumerate(choices, 1)]
        tables["insights"] = [{"pattern_title": body["p_title"], "pattern_body": body["p_body"],
                               "strengths": body["p_strengths"], "growth": body["p_growth"],
                               "stress_score": choices.count("a")}]
        steps.add("survey")
        self.respond(None)

    def save_message(self, body):
        messages = tables["chat_messages"]
        first = not messages and body.get("role") == "user" and body.get("content")
        second = len(messages) == 1 and "reply" in steps and body.get("role") == "assistant" and body.get("content") == REPLY
        if body.get("user_id") != USER or not (first or second):
            return self.respond({}, 400)
        row = dict(body, id=str(uuid4()), created_at=datetime.now(timezone.utc).isoformat())
        messages.append(row)
        if second:
            steps.add("saved")
        self.respond(row, 201)


if __name__ == "__main__":
    if sys.argv[1:] == ["--verify"]:
        with urlopen(f"http://{HOST}:{PORT}/verify", timeout=5) as response:
            report = json.load(response)
        print(json.dumps(report))
        sys.exit(0 if report["passed"] else 1)
    if sys.argv[1:]:
        sys.exit("Expected --verify or no arguments")
    with ThreadingHTTPServer((HOST, PORT), Fixture) as server:
        server.serve_forever()
