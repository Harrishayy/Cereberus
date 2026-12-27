"""Tests for the parts of run_llm_agent.py the viewer depends on.

The script's third-party imports are stubbed, so these run with only the
standard library (CI does not install openai, requests or python-dotenv)."""
import importlib.util
import pathlib
import sys
import tempfile
import types
import unittest
from unittest import mock

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "run_llm_agent.py"


def load():
    requests = types.ModuleType("requests")
    requests.exceptions = types.SimpleNamespace(RequestException=OSError)
    requests.get = None
    dotenv = types.ModuleType("dotenv")
    dotenv.load_dotenv = lambda *a, **k: None
    openai = types.ModuleType("openai")
    openai.OpenAI = object
    websocket = types.ModuleType("websocket")
    websocket.WebSocket = object
    stubs = {"requests": requests, "dotenv": dotenv, "openai": openai, "websocket": websocket}
    with mock.patch.dict(sys.modules, stubs):
        spec = importlib.util.spec_from_file_location("run_llm_agent", SCRIPT)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module


class RunLlmAgentTests(unittest.TestCase):
    def setUp(self):
        self.agent = load()

    def read_id(self, text):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "cgroup"
            path.write_text(text, encoding="utf-8")
            return self.agent.read_agent_id(str(path))

    def test_agent_id_comes_from_the_cgroup(self):
        self.assertEqual(self.read_id("0::/agent-sandbox/agt_0123abcdef\n"), "agt_0123abcdef")

    def test_no_agent_id_outside_the_sandbox(self):
        self.assertIsNone(self.read_id("0::/user.slice/user-1000.slice\n"))
        self.assertIsNone(self.agent.read_agent_id("/no/such/file"))

    def test_resolve_ips(self):
        self.assertEqual(self.agent.resolve_ips("http://127.0.0.1:8888/news"), ["127.0.0.1"])
        self.assertEqual(self.agent.resolve_ips("not a url"), [])
        self.assertEqual(self.agent.resolve_ips("http://host:notaport/"), [])
        with mock.patch.object(self.agent.socket, "getaddrinfo", side_effect=OSError):
            self.assertEqual(self.agent.resolve_ips("http://nowhere.invalid"), [])

    def test_blocked_fetch_is_reported_as_failed(self):
        with mock.patch.object(self.agent.requests, "get", side_effect=OSError("Operation not permitted")):
            text, outcome = self.agent.fetch_url("http://example.com")
        self.assertIn("Operation not permitted", text)
        self.assertEqual(outcome, {"ok": False, "error": "Operation not permitted"})

    def test_missing_key_is_published_as_a_crash(self):
        sent = []
        publisher = mock.Mock(agent_id=None)
        publisher.publish.side_effect = lambda t, d: sent.append((t, d))
        with mock.patch.object(self.agent, "RelayPublisher", return_value=publisher), \
                mock.patch.object(self.agent, "API_KEY", ""), \
                mock.patch.object(self.agent.sys, "stderr"):
            self.assertEqual(self.agent.run("task"), 2)
        self.assertEqual([t for t, _ in sent], ["session_start", "user_input", "crashed"])
        self.assertEqual(sent[0][1]["launch_mode"], "local")
        self.assertEqual(sent[1][1], {"text": "task"})
        self.assertEqual(sent[2][1]["exit_code"], 2)


if __name__ == "__main__":
    unittest.main()
