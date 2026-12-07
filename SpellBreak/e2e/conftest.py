"""Shared setup for the SpellBreak E2E tests (Playwright for Python + pytest).

- Starts e2e/fixture-server.js once per run: the real API on :3000 and the real phone app server on :4000,
  with an in-memory database (filled by the real seed scripts) and the AI in mock mode.
- Every test gets a fresh browser context (no cookies) and freshly seeded data.
- Every test fails if the page logs a JavaScript error, a request fails, or the API answers 4xx/5xx
  that the test didn't say it expects.

Run (from the SpellBreak folder):  python -m pytest e2e
"""
import os
import pathlib
import re
import socket
import subprocess
import time
import urllib.request

import pytest
from playwright.sync_api import sync_playwright

E2E_DIR = pathlib.Path(__file__).resolve().parent
PLATFORM = "http://localhost:3000"
PHONE = "http://localhost:4000"
QR_SAMPLES = E2E_DIR.parent / "mobile" / "samples" / "qr"

# Synthetic demo accounts made by backend/scripts/seedDemoUsers.js and seedSmartPause.js
JASON = ("jason.tan@spellbreak.test", "Demo@1234")
ALEX = ("alex.lim@spellbreak.test", "Demo@1234")
STAFF = ("nur.aisyah@spellbreak.test", "Staff@1234")


def _port_in_use(port):
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


@pytest.fixture(scope="session")
def fixture_server(tmp_path_factory):
    if os.environ.get("E2E_USE_RUNNING_SERVER") == "1":  # you started node e2e/fixture-server.js yourself
        yield
        return
    if _port_in_use(3000) or _port_in_use(4000):
        pytest.exit("Port 3000 or 4000 is already in use. Stop npm run dev (the E2E fixture server uses the same ports).", returncode=2)

    log_path = tmp_path_factory.mktemp("fixture") / "fixture-server.log"
    log = open(log_path, "w")
    proc = subprocess.Popen(["node", str(E2E_DIR / "fixture-server.js")], stdout=log, stderr=subprocess.STDOUT)
    deadline = time.time() + 30
    while time.time() < deadline:
        if proc.poll() is not None:
            log.close()
            pytest.exit("The E2E fixture server stopped while starting:\n" + log_path.read_text(), returncode=2)
        try:
            urllib.request.urlopen(PLATFORM + "/__e2e/state", timeout=1)
            urllib.request.urlopen(PHONE + "/", timeout=1)
            break
        except OSError:
            time.sleep(0.25)
    else:
        proc.kill()
        pytest.exit("The E2E fixture server didn't start within 30 seconds:\n" + log_path.read_text(), returncode=2)

    yield
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
    log.close()


@pytest.fixture(scope="session")
def browser(fixture_server):
    with sync_playwright() as p:
        b = p.chromium.launch(headless=os.environ.get("HEADED") != "1")
        yield b
        b.close()


class PageProblems:
    """Collects JavaScript errors, failed requests and unexpected HTTP errors while a test runs."""

    # A logged-out page always asks "who am I?" first, and gets 401: that's normal
    ALWAYS_ALLOWED = [(re.compile(r"/api/auth/me$"), 401)]

    def __init__(self):
        self.allowed = list(self.ALWAYS_ALLOWED)
        self.http = []
        self.console = []
        self.failed = []

    def allow(self, path_regex, status):
        """Say that this test expects an API answer, e.g. allow(r"/api/auth/login$", 401)."""
        self.allowed.append((re.compile(path_regex), status))

    def on_response(self, response):
        if response.status >= 400:
            path = response.url.split("?")[0]
            if not any(rx.search(path) and status == response.status for rx, status in self.allowed):
                self.http.append(f"{response.status} {response.request.method} {response.url}")

    def on_console(self, message):
        # "Failed to load resource" lines repeat the HTTP errors, which are checked above
        if message.type == "error" and not message.text.startswith("Failed to load resource"):
            self.console.append(message.text)

    def on_request_failed(self, request):
        if "ERR_ABORTED" in (request.failure or ""):  # a fetch cut off by leaving the page is fine
            return
        if not request.url.startswith(("http://localhost", "http://127.0.0.1")):  # e.g. Google Fonts with no internet
            return
        self.failed.append(f"{request.method} {request.url}: {request.failure}")

    def report(self):
        lines = []
        lines += [f"unexpected HTTP error: {x}" for x in self.http]
        lines += [f"console error: {x}" for x in self.console]
        lines += [f"request failed: {x}" for x in self.failed]
        return lines


@pytest.fixture
def problems():
    return PageProblems()


@pytest.fixture
def page(browser, problems, request):
    urllib.request.urlopen(urllib.request.Request(PLATFORM + "/__e2e/reset", method="POST"), timeout=5)
    viewport = {"width": 390, "height": 844} if request.node.get_closest_marker("phone") else {"width": 1280, "height": 900}
    context = browser.new_context(viewport=viewport)
    pg = context.new_page()
    pg.set_default_timeout(8000)
    pg.on("response", problems.on_response)
    pg.on("console", problems.on_console)
    pg.on("pageerror", lambda error: problems.console.append(f"uncaught: {error}"))
    pg.on("requestfailed", problems.on_request_failed)
    yield pg
    context.close()
    found = problems.report()
    assert not found, "The page had problems:\n  " + "\n  ".join(found)


def pytest_configure(config):
    config.addinivalue_line("markers", "phone: run at phone size (390 x 844)")


# ---------------------------------------------------------------- helpers used by the tests
def platform_login(pg, account):
    email, password = account
    pg.goto(PLATFORM + "/login.html")
    pg.fill("#email", email)
    pg.fill("#password", password)
    pg.click("#submitBtn")


def phone_login(pg, account):
    email, password = account
    pg.goto(PHONE + "/")
    pg.locator('[data-go="login"]').first.click()
    pg.fill("#loginEmail", email)
    pg.fill("#loginPassword", password)
    pg.click("#loginForm button[type=submit]")
    pg.locator("#loginForm").wait_for(state="detached")  # logged in (the app then opens Transfer)
    pg.click('#tabbar [data-go="home"]')
    pg.locator('[data-go="scan"]').first.wait_for()  # on the home screen
