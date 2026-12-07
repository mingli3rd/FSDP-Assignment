"""E2E tests for the SpellBreak platform (http://localhost:3000): login, Quick Scam Check, reports, staff triage."""
import re

import pytest
from playwright.sync_api import expect

from conftest import JASON, PLATFORM, STAFF, platform_login

CUSTOMER_PAGES = ["index.html", "scam-check.html", "verify.html", "call-check.html", "chat.html", "extension.html", "report.html"]
STAFF_PAGES = ["employee-dashboard.html", "analytics.html"]


# AC: Customers log in with their email and password; a wrong password is refused with a clear message
# Behavior: wrong password → "Invalid email or password" → right password → home page with the user's name
# @lane: fixture-e2e
# @dependency: full-system (in-memory database)
def test_login_with_wrong_then_right_password(page, problems):
    problems.allow(r"/api/auth/login$", 401)
    platform_login(page, (JASON[0], "WrongPass1"))
    expect(page.locator("#message")).to_have_text("Invalid email or password")

    page.fill("#password", JASON[1])
    page.click("#submitBtn")
    page.wait_for_url("**/index.html")
    expect(page.locator("#userChip")).to_contain_text("Jason Tan")


# AC: After 5 wrong passwords the login is locked for 15 minutes, with a clear message
# Behavior: 4 × "Invalid email or password" → 5th → "Too many wrong passwords…" → the right password is refused too
# @lane: fixture-e2e
# @dependency: full-system
def test_login_locks_after_five_wrong_passwords(page, problems):
    problems.allow(r"/api/auth/login$", 401)
    problems.allow(r"/api/auth/login$", 429)
    page.goto(PLATFORM + "/login.html")
    page.fill("#email", JASON[0])
    for attempt in range(4):
        page.fill("#password", f"WrongPass{attempt}")
        page.click("#submitBtn")
        expect(page.locator("#message")).to_have_text("Invalid email or password")
        expect(page.locator("#submitBtn")).to_be_enabled()
    page.fill("#password", "WrongPass4")
    page.click("#submitBtn")
    expect(page.locator("#message")).to_contain_text("Too many wrong passwords")

    page.fill("#password", JASON[1])
    page.click("#submitBtn")
    expect(page.locator("#message")).to_contain_text("try again in 15 minutes")
    assert page.url.endswith("/login.html")


# AC: Other sites can't show SpellBreak inside a frame (clickjacking)
# Behavior: the platform page and the phone app both send X-Frame-Options DENY and CSP frame-ancestors 'none'
# @lane: fixture-e2e
# @dependency: full-system
def test_pages_refuse_to_be_framed(page):
    for url in [PLATFORM + "/login.html", PLATFORM.replace("3000", "4000") + "/"]:
        headers = page.request.get(url).headers
        assert headers.get("x-frame-options") == "DENY", url
        assert "frame-ancestors 'none'" in headers.get("content-security-policy", ""), url
        assert "x-powered-by" not in headers, url


# AC: Logging out ends the session
# Behavior: log in → Log out → the user chip offers "Log in" again
# @lane: fixture-e2e
# @dependency: full-system
def test_logout(page):
    platform_login(page, JASON)
    page.wait_for_url("**/index.html")
    page.locator("#logoutBtn").click()
    page.wait_for_url("**/index.html")
    expect(page.locator("#userChip").get_by_role("link", name="Log in")).to_be_visible()


# AC: A new customer can register and then log in
# Behavior: fill the register form → account created → log in with it → home page
# @lane: fixture-e2e
# @dependency: full-system
def test_register_then_log_in(page):
    page.goto(PLATFORM + "/register.html")
    page.fill("#name", "Test Customer")
    page.fill("#email", "test.customer@spellbreak.test")
    page.fill("#password", "Demo@1234")
    page.fill("#confirmPassword", "Demo@1234")
    page.click("#submitBtn")
    expect(page.locator("#message")).to_contain_text(re.compile("created|log in", re.I))

    platform_login(page, ("test.customer@spellbreak.test", "Demo@1234"))
    page.wait_for_url("**/index.html")
    expect(page.locator("#userChip")).to_contain_text("Test Customer")


# AC: Registering twice with the same email is refused
# Behavior: register with Jason's email → 409 → the message is shown
# @lane: fixture-e2e
# @dependency: full-system
def test_register_with_an_email_already_used(page, problems):
    problems.allow(r"/api/auth/register$", 409)
    page.goto(PLATFORM + "/register.html")
    page.fill("#name", "Jason Again")
    page.fill("#email", JASON[0])
    page.fill("#password", "Demo@1234")
    page.fill("#confirmPassword", "Demo@1234")
    page.click("#submitBtn")
    expect(page.locator("#message")).to_contain_text("already exists")


# AC: The main SpellBreak journey: check a suspicious message, see why it's a scam, and report it to OCBC
# Behavior: Quick Scam Check (AI in mock mode, real masking + rules) → "Likely scam" → Report to OCBC
#           → send → case reference → the report is listed under "Your reports"
# @lane: fixture-e2e
# @dependency: full-system
def test_check_a_message_then_report_it(page):
    platform_login(page, JASON)
    page.wait_for_url("**/index.html")
    page.goto(PLATFORM + "/scam-check.html")
    page.fill("#message", "URGENT: Your OCBC account has been suspended. Verify within 10 minutes at ocbc-secure-login.co")
    page.click("#checkBtn")

    result = page.locator("#resultBody")
    expect(result).to_contain_text("Likely scam")
    expect(result).to_contain_text("Why SpellBreak flagged this")

    page.get_by_role("button", name="Report to OCBC").click()
    page.wait_for_url(re.compile(r"report\.html\?check=\d+"))
    expect(page.locator("#reportView")).to_contain_text("What to send")
    page.click("#sendCase")

    page.wait_for_url(re.compile(r"report\.html\?case=\d+"))
    expect(page.locator("#reportView")).to_contain_text(re.compile(r"RC-\d{4}"))
    expect(page.locator("#reportView")).to_contain_text("Sent to OCBC")
    ref = re.search(r"RC-\d{4}", page.locator("#reportView").inner_text()).group(0)

    page.goto(PLATFORM + "/report.html")
    expect(page.locator("#reportView")).to_contain_text(ref)


# AC: Messages too short to check get a clear message instead of a result
# Behavior: "hi" → API 400 → toast with the API's message → no result shown
# @lane: fixture-e2e
# @dependency: full-system
def test_scam_check_with_too_little_text(page, problems):
    problems.allow(r"/api/checks$", 400)
    platform_login(page, JASON)
    page.wait_for_url("**/index.html")
    page.goto(PLATFORM + "/scam-check.html")
    page.fill("#message", "hi")
    page.click("#checkBtn")
    expect(page.get_by_text("at least 3 characters")).to_be_visible()
    expect(page.locator("#resultBody")).to_be_hidden()


# AC: Logged-out visitors can still try a check, and are asked to log in to report
# Behavior: logged out → check → demo result with a "Log in" prompt; report page → "Log in to report"
# @lane: fixture-e2e
# @dependency: full-system
def test_logged_out_visitor(page, problems):
    for path in [r"/api/checks$", r"/api/cases/mine$", r"/api/checks/mine$"]:
        problems.allow(path, 401)
    page.goto(PLATFORM + "/scam-check.html")
    page.click("#checkBtn")
    expect(page.locator("#resultBody")).to_contain_text("Likely scam")
    expect(page.locator("#resultBody").get_by_role("link", name="Log in")).to_be_visible()

    page.goto(PLATFORM + "/report.html")
    expect(page.locator("#reportView")).to_contain_text("Log in to report a scam")


# AC: Staff triage reported cases: open a case, take an action, and it's recorded in the audit trail
# Behavior: staff login → dashboard lists cases → open the seeded case → Escalate → status "Escalated", owner set
# @lane: fixture-e2e
# @dependency: full-system
def test_staff_escalate_a_case(page):
    platform_login(page, STAFF)
    page.wait_for_url("**/employee-dashboard.html")
    rows = page.locator("#caseRows tr")
    expect(rows.first).to_contain_text("RC-")

    seeded = rows.filter(has_text="Impersonation").first
    seeded.click()
    detail = page.locator("#caseDetail")
    expect(detail).to_contain_text("Status: In review")
    detail.get_by_role("button", name="Escalate").click()

    expect(detail).to_contain_text("Status: Escalated")
    expect(detail).to_contain_text("Nur Aisyah")
    expect(page.locator("#caseRows tr").filter(has_text="Impersonation").first).to_contain_text("Escalated")


# AC: A customer's report reaches the staff dashboard
# Behavior: Jason checks and reports → staff logs in → the new case is on the dashboard
# @lane: fixture-e2e
# @dependency: full-system
def test_customer_report_reaches_staff(page):
    platform_login(page, JASON)
    page.wait_for_url("**/index.html")
    page.goto(PLATFORM + "/scam-check.html")
    page.click("#checkBtn")
    page.get_by_role("button", name="Report to OCBC").click()
    page.click("#sendCase")
    page.wait_for_url(re.compile(r"report\.html\?case=\d+"))
    ref = re.search(r"RC-\d{4}", page.locator("#reportView").inner_text()).group(0)

    platform_login(page, STAFF)
    page.wait_for_url("**/employee-dashboard.html")
    expect(page.locator("#caseRows")).to_contain_text(ref)


# AC: Customers can't use the staff portal; staff only use the staff portal
# Behavior: customer opens the dashboard → "for OCBC staff accounts only"; staff opens a customer page → sent to the dashboard
# @lane: fixture-e2e
# @dependency: full-system
def test_each_role_stays_in_its_own_portal(page, problems):
    problems.allow(r"/api/employee/cases$", 403)
    platform_login(page, JASON)
    page.wait_for_url("**/index.html")
    page.goto(PLATFORM + "/employee-dashboard.html")
    expect(page.locator("#caseRows")).to_contain_text("This page is for OCBC staff accounts only.")

    platform_login(page, STAFF)
    page.wait_for_url("**/employee-dashboard.html")
    page.goto(PLATFORM + "/scam-check.html")
    page.wait_for_url("**/employee-dashboard.html")


# AC: Every page loads without JavaScript errors or failed API calls
# Behavior: open each page as the right kind of user → no console errors, no unexpected 4xx/5xx
# @lane: fixture-e2e
# @dependency: full-system
@pytest.mark.parametrize("account,pages", [(JASON, CUSTOMER_PAGES), (STAFF, STAFF_PAGES)], ids=["customer", "staff"])
def test_pages_load_cleanly(page, account, pages):
    platform_login(page, account)
    page.wait_for_url(re.compile(r"(index|employee-dashboard)\.html"))
    for name in pages:
        page.goto(f"{PLATFORM}/{name}")
        page.wait_for_load_state("networkidle")
        expect(page.locator("body")).not_to_be_empty()
