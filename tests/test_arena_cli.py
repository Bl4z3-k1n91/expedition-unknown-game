import argparse
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


ARENA = runpy.run_path(str(Path(__file__).resolve().parents[1] / "public" / "arena.py"))
ARENA_GLOBALS = ARENA["status"].__globals__


class ArenaReceiptTests(unittest.TestCase):
    def test_doctor_can_check_the_arena_server(self):
        args = argparse.Namespace(server="http://arena.local:3000")
        with patch.dict(ARENA_GLOBALS, {"request": lambda server, route, body: {"ok": True}}), redirect_stdout(StringIO()) as output:
            ARENA["doctor"](args)
        self.assertIn("ARENA client ready", output.getvalue())
        self.assertIn("Connected to http://arena.local:3000", output.getvalue())

    def status_after_resume(self, receipt):
        session = {"server": "http://localhost:3000", "room": "123456", "player": "memory-team", "teamToken": "team-token"}
        args = argparse.Namespace(server=session["server"], room=session["room"], team=session["player"], resume=True)
        room = {"room": {"eventId": "ragtron"}}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / ".arena" / "session.json"
            with patch.dict(ARENA_GLOBALS, {"SESSION": path}), patch("getpass.getpass", return_value=session["teamToken"]):
                def request(server, route, body, *, binary=False):
                    self.assertEqual(server, session["server"])
                    if route == "/api/room":
                        if body["action"] == "reconnect":
                            self.assertEqual(body["teamToken"], session["teamToken"])
                        else:
                            self.assertEqual(body["action"], "get")
                        return room
                    self.assertEqual(route, "/api/ragtron")
                    self.assertEqual(body, {"action": "receipt", **{key: session[key] for key in ("room", "player", "teamToken")}})
                    return receipt

                with patch.dict(ARENA_GLOBALS, {"request": request}), redirect_stdout(StringIO()) as output:
                    ARENA["login"](args)
                    self.assertEqual(json.loads(path.read_text(encoding="utf-8")), session)
                    ARENA["status"]()
        return output.getvalue()

    def test_fresh_cli_session_fetches_published_zero_score(self):
        output = self.status_after_resume({
            "submission": {"id": "official-id", "status": "graded"},
            "roundStatus": "published",
            "score": {"points": 0, "hits": 0, "total": 150},
        })
        self.assertIn("Submission official-id: graded", output)
        self.assertIn("Official score: 0.00/15 (0/150 retrieved)", output)

    def test_fresh_cli_session_distinguishes_pending_from_no_submission(self):
        pending = self.status_after_resume({
            "submission": {"id": "pending-id", "status": "graded"},
            "roundStatus": "closing", "score": None,
        })
        empty = self.status_after_resume({"submission": None, "roundStatus": "open", "score": None})
        self.assertIn("Official results pending.", pending)
        self.assertIn("No official submission recorded for this team", empty)
        self.assertNotIn("pending", empty)
