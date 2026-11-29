// SCRUM-19: loads the synthetic bank accounts Smart Pause is tested and demoed on.
//   npm run seed:pause        (after running database/migrations/scrum19_smart_pause.sql)
//
// Safe to run again: it resets the two demo accounts to the same history (with fresh dates),
// and turns their SpellBreak extension on with the default settings (pause at 2 signals).
// All people, accounts and amounts are made up.
//
// Demo cases:
//   Jason Tan, 34 (jason.tan@spellbreak.test / Demo@1234):
//     S$20,000 to Lee Wei Ming, a new account  -> paused (new payee, unusual amount, 65% of balance)
//     S$500 to Mum & Dad, his usual allowance  -> goes straight through
//   Alex Lim (alex.lim@spellbreak.test / Demo@1234), the mobile demo's deepfake "boss" story:
//     S$4,800 to Apex Trading Pte Ltd          -> paused (new payee, unusual amount, 60% of balance,
//                                                 and another customer reported this account)

const dotenv = require("dotenv");
dotenv.config();

const crypto = require("crypto");
const bcrypt = require("bcrypt");
const sql = require("mssql");
const userModel = require("../models/userModel");
const demoSeedModel = require("../models/demoSeedModel");
const settingsModel = require("../models/settingsModel");

async function ensureCustomer(name, email, password) {
  const existing = await userModel.getUserAuthByEmail(email);
  if (existing) return existing.id;
  const passwordHash = await bcrypt.hash(password, 10);
  const id = await userModel.createUser(name, email, passwordHash);
  console.log(`Created customer ${email}`);
  return id;
}

// A payee paid on a regular schedule: amounts cycle through the list, every `every` days
function regular(payee, amounts, every, count, offset = 0) {
  return Array.from({ length: count }, (_, i) => ({ ...payee, amount: amounts[i % amounts.length], days_ago: offset + i * every }));
}

// ---------- Jason Tan, 34 ----------
const PARENTS = { payee_name: "Mum & Dad", payee_account: "120-98765-4" };
const RACHEL = { payee_name: "Rachel Tan", payee_account: "601-778899-001" };
const KELVIN = { payee_name: "Kelvin Ng", payee_account: "027-333444-5" };
const AIRCON = { payee_name: "CoolBreeze Aircon Services", payee_account: "712-004455-1" };

const JASON = {
  account_name: "360 Account",
  balance: 30850.4,
  payees: [
    { ...PARENTS, days_ago: 900 },
    { ...RACHEL, days_ago: 700 },
    { ...KELVIN, days_ago: 420 },
    { ...AIRCON, days_ago: 130 },
  ],
  transfers: [
    ...regular(PARENTS, [500], 30, 6, 2),
    ...regular(RACHEL, [250, 180, 320, 400], 38, 4, 9),
    ...regular(KELVIN, [18, 24, 32, 15, 27, 40, 22], 21, 7, 4),
    { ...AIRCON, amount: 1180, days_ago: 128 },
  ],
};

// ---------- Alex Lim ----------
const MUM = { payee_name: "Mum", payee_account: "120-45678-9" };
const SARAH = { payee_name: "Sarah Lim", payee_account: "601-223344-001" };
const LANDLORD = { payee_name: "Tan Kok Wee (room rental)", payee_account: "380-111222-3" };
const MARCUS = { payee_name: "Marcus Ong", payee_account: "027-555123-4" };

const ALEX = {
  account_name: "360 Account",
  balance: 7950.12,
  payees: [
    { ...MUM, days_ago: 800 },
    { ...SARAH, days_ago: 600 },
    { ...LANDLORD, days_ago: 400 },
    { ...MARCUS, days_ago: 250 },
  ],
  transfers: [
    ...regular(MUM, [300], 30, 6, 1),
    ...regular(LANDLORD, [1100], 30, 6, 3),
    ...regular(SARAH, [60, 80, 50, 75], 40, 4, 12),
    ...regular(MARCUS, [22, 45, 18, 60, 35, 28], 26, 6, 6),
  ],
};

// Another synthetic customer already reported the deepfake "boss" payee from the mobile demo
const APEX_REPORT = {
  payee_name: "Apex Trading Pte Ltd",
  payee_account: "451-302-2291",
  amount: 3600,
  amount_note: "S$3,600 to new payee",
  summary: "Video call from someone who looked and sounded like my director, asking for an urgent supplier payment.",
  evidence: "Synthetic seed case: deepfake video call asking for an urgent payment to Apex Trading Pte Ltd.",
  signals: ["Urgency", "Secrecy", "New payee", "Deepfake video call"],
};

async function main() {
  const jasonId = await ensureCustomer("Jason Tan", "jason.tan@spellbreak.test", "Demo@1234");
  const alexId = await ensureCustomer("Alex Lim", "alex.lim@spellbreak.test", "Demo@1234");
  // The reporter can't log in: a random password nobody knows
  const reporterId = await ensureCustomer("Priya Nair", "priya.nair@seed.synthetic.test", crypto.randomBytes(24).toString("hex"));

  // Run database/migrations/scrum19_extension_settings.sql first
  const extensionOn = { ...settingsModel.DEFAULTS, extension_on: true };
  await settingsModel.saveSettings(jasonId, extensionOn);
  await settingsModel.saveSettings(alexId, extensionOn);

  await demoSeedModel.resetDemoAccount(jasonId, JASON);
  console.log(`Jason Tan: S$${JASON.balance.toLocaleString("en-SG")} balance, ${JASON.transfers.length} past transfers`);
  await demoSeedModel.resetDemoAccount(alexId, ALEX);
  console.log(`Alex Lim: S$${ALEX.balance.toLocaleString("en-SG")} balance, ${ALEX.transfers.length} past transfers`);

  const added = await demoSeedModel.addPayeeReport(reporterId, APEX_REPORT);
  console.log(added ? "Added a report about Apex Trading Pte Ltd from another customer" : "Apex Trading Pte Ltd report already there");
}

main()
  .then(() => console.log("Smart Pause demo accounts ready."))
  .catch((error) => {
    console.error("Could not load the Smart Pause demo accounts.");
    console.error("Check backend/.env, and that schema.sql, migrations/scrum19_smart_pause.sql and migrations/scrum19_extension_settings.sql have been run.");
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => sql.close());
