// P6 Extension settings: the extension on/off, its features, and how many signals must
// stack up before Smart Pause steps in. Saved to the customer's account (GET/PUT /api/settings),
// so the mobile app and the Smart Pause check on the server use the same settings (SCRUM-19).
const thresholdBtns = document.querySelectorAll("#threshold [data-n]");
const hint = document.getElementById("thresholdHint");
const preview = document.getElementById("pausePreview");

const HINTS = {
  1: "Most cautious: you may see a pause on some normal payments. A reported payee always pauses.",
  2: "We suggest 2. A reported payee always pauses.",
  3: "Fewest pauses: only clearly unusual transfers. A reported payee always pauses.",
};
const PREVIEWS = {
  1: "With 1 signal, I’d pause any transfer to a new payee so you can check first.",
  2: "With 2 signals, I’d pause a transfer to a new payee that’s far above your usual amount.",
  3: "With 3 signals, I’d only pause a large, unusual transfer to a new payee, like most scam payments.",
};

let threshold = 2;

function setThreshold(n) {
  threshold = n;
  thresholdBtns.forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.n) === n)));
  hint.textContent = HINTS[n];
  const bubble = preview.querySelector(".bubble");
  if (bubble) bubble.textContent = PREVIEWS[n];
}

thresholdBtns.forEach((b) => b.addEventListener("click", () => setThreshold(Number(b.dataset.n))));

// Load the customer's saved settings
async function loadSettings() {
  try {
    const response = await fetch(`${apiBaseUrl}/api/settings`, { credentials: "include" });
    if (!response.ok) throw new Error(String(response.status));
    const settings = await response.json();
    document.getElementById("extensionOn").checked = settings.extension_on;
    document.querySelectorAll("[data-feature]").forEach((el) => {
      if (el.dataset.feature in settings.features) el.checked = settings.features[el.dataset.feature];
    });
    setThreshold(settings.pause_threshold);
  } catch (error) {
    showToast("Couldn’t load your settings. Check that you’re logged in.", "error");
  }
}

document.getElementById("saveExt").addEventListener("click", async () => {
  const features = {};
  document.querySelectorAll("[data-feature]").forEach((el) => (features[el.dataset.feature] = el.checked));
  const extensionOn = document.getElementById("extensionOn").checked;
  const button = document.getElementById("saveExt");
  button.disabled = true;
  try {
    const response = await fetch(`${apiBaseUrl}/api/settings`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ extension_on: extensionOn, features, pause_threshold: threshold }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Couldn’t save your settings.");
    const on = Object.values(features).filter(Boolean).length;
    showToast(
      extensionOn
        ? `Changes saved. ${on} features on, pausing at ${threshold} signal${threshold > 1 ? "s" : ""}.`
        : "Changes saved. The extension is off, so nothing will be paused."
    );
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    button.disabled = false;
  }
});

loadSettings();
