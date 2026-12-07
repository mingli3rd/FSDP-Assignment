"""E2E tests for the phone banking app (http://localhost:4000): Smart Pause and Scan & pay (SCRUM-19, 48, 49)."""
import re

import pytest
from playwright.sync_api import expect

import json
import urllib.request

from conftest import ALEX, JASON, PHONE, PLATFORM, QR_SAMPLES, phone_login

pytestmark = pytest.mark.phone


def open_scan(page):
    page.locator('[data-go="scan"]').first.click()
    page.locator("#qrPicture").wait_for(state="attached")


def scan(page, sample):
    page.set_input_files("#qrPicture", str(QR_SAMPLES / f"{sample}.png"))


def overlay(page):
    return page.locator(".sb-overlay")


def choose(page, label):
    overlay(page).locator("[data-sb]", has_text=label).first.click()


def white_png(width, height):
    """A plain white PNG made with the standard library (no QR code in it)."""
    import struct
    import zlib

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    rows = b"".join(b"\x00" + b"\xff" * (width * 3) for _ in range(height))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def balance(page):
    text = page.locator("body").inner_text()
    return float(re.search(r"S\$([\d,]+\.\d{2})", text).group(1).replace(",", ""))


# AC: A usual payment goes straight through without a pause
# Behavior: transfer S$500 to the saved payee "Mum & Dad" → "Payment sent" → balance down by S$500
# @lane: fixture-e2e
# @dependency: full-system
def test_usual_transfer_goes_straight_through(page):
    phone_login(page, JASON)
    page.click('#tabbar [data-go="transfer"]')
    mum = page.locator("#payeeSelect option", has_text="Mum & Dad").get_attribute("value")
    page.select_option("#payeeSelect", mum)
    page.fill("#amountInput", "500")
    page.click("#transferNow")
    expect(page.get_by_text("Payment sent")).to_be_visible()
    expect(overlay(page)).to_have_count(0)
    expect(page.locator("body")).to_contain_text("S$500.00 to Mum & Dad")


# AC: Smart Pause stops an unusual transfer and says why; cancelling sends nothing
# Behavior: S$4,800 to a new payee → Smart Pause overlay with reasons → Cancel transfer → no money moved
# @lane: fixture-e2e
# @dependency: full-system
def test_smart_pause_on_an_unusual_transfer(page):
    phone_login(page, JASON)
    before = balance(page)
    page.click('#tabbar [data-go="transfer"]')
    page.fill("#payeeName", "Unknown Person")
    page.fill("#payeeAccount", "999-888-7777")
    page.fill("#amountInput", "4800")
    page.click("#transferNow")

    expect(overlay(page)).to_contain_text("Let’s pause for a moment")
    expect(overlay(page)).to_contain_text("never sent money to Unknown Person")
    choose(page, "Cancel")
    expect(overlay(page)).to_have_count(0)

    page.goto(page.url.split("#")[0])
    page.locator('[data-go="scan"]').first.wait_for()
    assert balance(page) == before


# AC: A "government fine" QR that pays a personal account is flagged, and the customer can report it
# Behavior: scan fake-ura-fine.png → "What are you paying for?" → Government fine → warning → Report this QR → case reference
# @lane: fixture-e2e
# @dependency: full-system
def test_fake_government_fine_qr_is_flagged_and_reported(page):
    phone_login(page, JASON)
    open_scan(page)
    scan(page, "fake-ura-fine")

    expect(overlay(page)).to_contain_text("What are you paying for?")
    overlay(page).locator(".sb-option", has_text="Government fine").click()
    expect(overlay(page)).to_contain_text("This QR pays a person, not a government agency")
    choose(page, "Report this QR")

    expect(page.locator("body")).to_contain_text("QR reported, nothing was paid")
    expect(page.locator("body")).to_contain_text(re.compile(r"RC-\d{4}"))


# AC: Once one customer reports a QR payee, other customers are warned before paying
# Behavior: Jason reports the fake fine → Alex scans the same QR → "This payee has been reported as a scam", without asking the purpose
# @lane: fixture-e2e
# @dependency: full-system
def test_reported_qr_warns_the_next_customer(page):
    phone_login(page, JASON)
    open_scan(page)
    scan(page, "fake-ura-fine")
    overlay(page).locator(".sb-option", has_text="Government fine").click()
    choose(page, "Report this QR")
    expect(page.locator("body")).to_contain_text("QR reported")

    page.context.clear_cookies()
    phone_login(page, ALEX)
    open_scan(page)
    scan(page, "fake-ura-fine")
    expect(overlay(page)).to_contain_text("This payee has been reported as a scam")
    choose(page, "Cancel payment")
    expect(overlay(page)).to_have_count(0)


# AC: A shop QR pays the shop, for the amount in the QR
# Behavior: scan kopi-corner.png → Shop or merchant → no warning → Pay S$4.80 → "Payment sent" → balance down by S$4.80
# @lane: fixture-e2e
# @dependency: full-system
def test_shop_qr_pays(page):
    phone_login(page, JASON)
    before = balance(page)
    open_scan(page)
    scan(page, "kopi-corner")
    overlay(page).locator(".sb-option", has_text="Shop or merchant").click()
    expect(overlay(page)).to_have_count(0)
    expect(page.locator("body")).to_contain_text("KOPI CORNER PTE LTD")
    page.click("#qrPay")

    expect(page.get_by_text("Payment sent")).to_be_visible()
    expect(page.locator("body")).to_contain_text(f"Balance now S${before - 4.80:,.2f}")


# AC: A QR that opens a website or has been tampered with is stopped before any payment
# Behavior: scan fake-website.png / tampered-qr.png → stop overlay → Cancel payment
# @lane: fixture-e2e
# @dependency: full-system
@pytest.mark.parametrize(
    "sample,warning",
    [("fake-website", "This QR opens a website, not a payment"), ("tampered-qr", "This QR code has been changed or is damaged")],
)
def test_dangerous_qr_is_stopped(page, sample, warning):
    phone_login(page, JASON)
    open_scan(page)
    scan(page, sample)
    expect(overlay(page)).to_contain_text(warning)
    expect(overlay(page).locator("[data-sb]", has_text="Pay anyway")).to_have_count(0)
    choose(page, "Cancel payment")
    expect(overlay(page)).to_have_count(0)


# AC: A QR without an amount asks the customer for one before paying
# Behavior: scan carousell-seller.png → A person → Pay with no amount → "Enter the amount to pay." → 25 → paid
# @lane: fixture-e2e
# @dependency: full-system
def test_qr_without_an_amount(page):
    phone_login(page, JASON)
    open_scan(page)
    scan(page, "carousell-seller")
    overlay(page).locator(".sb-option", has_text="A person").click()
    expect(overlay(page)).to_have_count(0)

    page.click("#qrPay")
    expect(page.locator("#qrPayError")).to_have_text("Enter the amount to pay.")
    page.fill("#qrAmount", "25")
    page.click("#qrPay")
    expect(page.locator("body")).to_contain_text("S$25.00 to LIM SIEW LING")


# AC: A picture with no QR in it gets a clear message
# Behavior: choose an image that isn't a QR → "Couldn’t find a QR code in that picture"
# @lane: fixture-e2e
# @dependency: full-system
def test_picture_without_a_qr(page, tmp_path):
    blank = tmp_path / "blank.png"
    blank.write_bytes(white_png(64, 64))
    phone_login(page, JASON)
    open_scan(page)
    page.set_input_files("#qrPicture", str(blank))
    expect(page.locator("#qrError")).to_contain_text("Couldn’t find a QR code in that picture")


def last_transfer():
    with urllib.request.urlopen(PLATFORM + "/__e2e/state") as r:
        return json.load(r)["transfers"][-1]


# AC: Logging in from a screen that needed it takes you back to that screen
# Behavior: logged out → Scan & pay → "Log in" → log in → back on Scan & pay (not Transfer)
# @lane: fixture-e2e
# @dependency: full-system
def test_login_returns_to_the_screen_that_asked(page):
    page.goto(PHONE + "/")
    page.locator('[data-go="scan"]').first.click()
    expect(page.locator("#screen")).to_contain_text("Log in to pay with a QR code")
    page.locator('#screen [data-go="login"]').click()
    page.fill("#loginEmail", JASON[0])
    page.fill("#loginPassword", JASON[1])
    page.click("#loginForm button[type=submit]")

    expect(page.locator("#qrPicture")).to_be_attached()
    assert page.url.endswith("#scan")
    page.go_back()  # the login screen isn't kept in Back
    expect(page.locator("#loginForm")).to_have_count(0)


# AC: The phone's Back and Forward buttons move between screens
# Behavior: Home → Pay → Scan & pay → Back → Pay → Back → Home → Forward → Pay
# @lane: fixture-e2e
# @dependency: full-system
def test_back_and_forward_buttons(page):
    phone_login(page, JASON)
    page.click('#tabbar [data-go="transfer"]')
    expect(page.locator("#transferForm")).to_be_visible()
    page.click('#tabbar [data-go="home"]')
    page.locator('[data-go="scan"]').first.click()
    expect(page.locator("#qrPicture")).to_be_attached()

    page.go_back()
    expect(page.locator('[data-go="scan"]').first).to_be_visible()  # Home
    page.go_back()
    expect(page.locator("#transferForm")).to_be_visible()
    page.go_forward()
    expect(page.locator('[data-go="scan"]').first).to_be_visible()


# AC: Leaving Smart Pause with Back never sends the money
# Behavior: unusual transfer → Smart Pause → phone Back → pop-up closes → transfer saved as cancelled, balance unchanged
# @lane: fixture-e2e
# @dependency: full-system
def test_back_during_smart_pause_cancels_the_transfer(page):
    phone_login(page, JASON)
    before = balance(page)
    page.click('#tabbar [data-go="transfer"]')
    page.fill("#payeeName", "Unknown Person")
    page.fill("#payeeAccount", "999-888-7777")
    page.fill("#amountInput", "4800")
    page.click("#transferNow")
    expect(overlay(page)).to_contain_text("Let’s pause for a moment")

    page.go_back()
    expect(overlay(page)).to_have_count(0)
    expect(page.get_by_text("Transfer cancelled")).to_be_visible()
    expect(page.locator('[data-go="scan"]').first).to_be_visible()  # stayed where Back took them
    assert last_transfer()["status"] == "cancelled"
    assert balance(page) == before


# AC: Leaving the QR check with Back never pays
# Behavior: scan the fake fine → "What are you paying for?" → phone Back → QR check saved as cancelled
# @lane: fixture-e2e
# @dependency: full-system
def test_back_during_qr_check_cancels_it(page):
    phone_login(page, JASON)
    open_scan(page)
    scan(page, "fake-ura-fine")
    expect(overlay(page)).to_contain_text("What are you paying for?")

    page.go_back()
    expect(overlay(page)).to_have_count(0)
    expect(page.get_by_text("Payment cancelled. Nothing was sent.")).to_be_visible()
    with urllib.request.urlopen(PLATFORM + "/__e2e/state") as r:
        assert json.load(r)["qr"][-1]["user_action"] == "cancelled"


# AC: Amounts finer than cents are refused with a clear message, not rounded
# Behavior: transfer S$10.236 → "up to 2 decimal places" → nothing sent
# @lane: fixture-e2e
# @dependency: full-system
def test_amount_finer_than_cents_is_refused(page, problems):
    problems.allow(r"/api/transfers$", 400)
    phone_login(page, JASON)
    page.click('#tabbar [data-go="transfer"]')
    mum = page.locator("#payeeSelect option", has_text="Mum & Dad").get_attribute("value")
    page.select_option("#payeeSelect", mum)
    page.fill("#amountInput", "10.236")
    page.click("#transferNow")
    expect(page.locator("#transferError")).to_contain_text("up to 2 decimal places")
