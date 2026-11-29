// SCRUM-28: matching checks to the known AI-scam library.
// The library is read from the real migration file, so these tests check the real data.
const fs = require("fs");
const path = require("path");
const { matchScamType, attachMatch, channelOf, hasWord, nameFor } = require("../../services/scamLibrary");
const { SCAM_TYPES } = require("../../services/ai/scamSchema");

function loadLibraryFromMigration() {
  const sqlText = fs.readFileSync(path.join(__dirname, "../../../database/migrations/scrum28_scam_library.sql"), "utf8");
  const values = sqlText.slice(sqlText.indexOf("USING (VALUES"), sqlText.indexOf(") AS source"));
  const str = "N?'((?:[^']|'')*)'";
  const row = new RegExp(`\\(${str},\\s*${str},\\s*${str},\\s*${str},\\s*${str},\\s*${str},\\s*(\\d+)\\)`, "g");
  const un = (s) => s.replace(/''/g, "'");
  return [...values.matchAll(row)].map((m) => ({
    code: un(m[1]),
    name: un(m[2]),
    explanation: un(m[3]),
    channels: m[4].split(","),
    who_words: JSON.parse(un(m[5])),
    usual_tricks: JSON.parse(un(m[6])),
  }));
}

const LIBRARY = loadLibraryFromMigration();

const result = (over = {}) => ({
  level: "likely_scam",
  confidence: 0.9,
  claimed_identity: "",
  requested_action: "",
  tricks: [],
  extracted: { links: [], phone_numbers: [], bank_accounts: [] },
  scam_type: "other",
  ai_indicators: { public_figure_endorsement: false, claims_known_person: false, personal_details_used: false, ai_generated_signs: [] },
  safe_actions: [],
  ...over,
});
const found = (match) => match.usual_tricks.filter((t) => t.found).map((t) => t.name);

describe("scam library data", () => {
  test("has the 10 scam types, each with an explanation and usual tricks", () => {
    expect(LIBRARY.length).toBe(10);
    LIBRARY.forEach((t) => {
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.explanation.length).toBeGreaterThan(20);
      expect(t.usual_tricks.length).toBeGreaterThan(1);
    });
  });

  test("every library code is a scam type the AI can return", () => {
    LIBRARY.forEach((t) => expect(SCAM_TYPES.includes(t.code)).toBe(true));
  });

  test("includes the types named in the ticket", () => {
    const codes = LIBRARY.map((t) => t.code);
    ["deepfake_investment", "deepfake_government", "voice_clone_family", "fake_friend_code"].forEach((c) => expect(codes.includes(c)).toBe(true));
  });
});

describe("matchScamType", () => {
  test("cloned family voice note", () => {
    const m = matchScamType(
      result({
        scam_type: "voice_clone_family",
        claimed_identity: "your son",
        requested_action: "transfer S$3,000 to a friend's account",
        tricks: [{ name: "Urgency", quote: "I need it now" }, { name: "Secrecy", quote: "Don't tell Dad" }],
        ai_indicators: { claims_known_person: true },
      }),
      LIBRARY,
      { texts: ["Ma, it's me. I lost my phone, this is my new number. I need it now. Don't tell Dad."], mediaType: "audio" }
    );
    expect(m.code).toBe("voice_clone_family");
    expect(m.strength).toBe("close");
    expect(found(m).includes("Asks you to keep it secret")).toBe(true);
    expect(found(m).includes("Calling from a new number")).toBe(true);
  });

  test("finds the type even when the AI only said 'other' (fake officer on a video call)", () => {
    const m = matchScamType(
      result({
        claimed_identity: "police inspector",
        requested_action: "move money to a safe account for checking",
        tricks: [{ name: "Threat", quote: "there is a warrant for your arrest" }],
      }),
      LIBRARY,
      { texts: ["Your account is linked to money laundering. Do not tell anyone."], source: "Video call", mediaType: "video" }
    );
    expect(m.code).toBe("deepfake_government");
  });

  test("fake friend asking for a code", () => {
    const m = matchScamType(
      result({ claimed_identity: "a friend", requested_action: "send the 6-digit code", tricks: [{ name: "Asks for codes", quote: "send me the code" }] }),
      LIBRARY,
      { texts: ["Hey bro, I sent you a code by mistake, can you send it to me?"], source: "WhatsApp" }
    );
    expect(m.code).toBe("fake_friend_code");
    expect(found(m).includes("Says it was sent by mistake")).toBe(true);
  });

  test("a famous face promoting an investment", () => {
    const m = matchScamType(
      result({ scam_type: "other", requested_action: "deposit S$250 to start trading", tricks: [{ name: "Too good to be true", quote: "guaranteed 30% returns" }], ai_indicators: { public_figure_endorsement: true } }),
      LIBRARY,
      { texts: ["The Prime Minister recommends this platform."] }
    );
    expect(m.code).toBe("deepfake_investment");
  });

  test("deepfake boss on a video call", () => {
    const m = matchScamType(
      result({ scam_type: "deepfake_executive", claimed_identity: "your boss David", requested_action: "pay a vendor S$4,800", tricks: [{ name: "Urgency", quote: "urgently" }] }),
      LIBRARY,
      { texts: ["My boss David video called me and asked me to pay a vendor S$4,800 urgently. He said he'd pay me back tomorrow."], source: "Video call" }
    );
    expect(m.code).toBe("deepfake_executive");
    expect(m.strength).toBe("close");
  });

  test("AI phishing SMS beats the bank-voice type", () => {
    const m = matchScamType(
      result({ scam_type: "ai_phishing_message", claimed_identity: "OCBC", requested_action: "click the link and log in", tricks: [{ name: "Fake link", quote: "http://ocbc-secure.co" }, { name: "Urgency", quote: "within 24 hours" }] }),
      LIBRARY,
      { texts: ["OCBC: Your account is suspended. Log in within 24 hours at http://ocbc-secure.co"], source: "SMS" }
    );
    expect(m.code).toBe("ai_phishing_message");
  });

  test("no common signs is never matched", () => {
    expect(matchScamType(result({ level: "no_common_signs", scam_type: "none" }), LIBRARY, { texts: ["Hi ma, dinner at 7?"] })).toBe(null);
  });

  test("too little to go on gives no match", () => {
    expect(matchScamType(result({ level: "some_signs", tricks: [{ name: "Odd wording", quote: "kindly revert" }] }), LIBRARY, { texts: ["Kindly revert."] })).toBe(null);
  });

  test("empty library gives no match", () => {
    expect(matchScamType(result({ scam_type: "job_scam" }), [], {})).toBe(null);
  });
});

describe("helpers", () => {
  test("hasWord matches whole words only", () => {
    expect(hasWord("ma, it's me", "ma")).toBe(true);
    expect(hasWord("my manager called", "ma")).toBe(false);
    expect(hasWord("go to www.example.com", "www.")).toBe(true);
    expect(hasWord("pay s$5", "")).toBe(false);
  });

  test("channelOf", () => {
    expect(channelOf({ mediaType: "video" })).toBe("video_call");
    expect(channelOf({ mediaType: "audio", source: "Phone call" })).toBe("voice_call");
    expect(channelOf({ mediaType: "audio", source: "WhatsApp" })).toBe("voice_note");
    expect(channelOf({ mediaType: "image" })).toBe("image");
    expect(channelOf({ source: "SMS" })).toBe("message");
  });
});

describe("attachMatch", () => {
  test("adds the match and fills in 'other'", async () => {
    const r = result({ claimed_identity: "a friend", tricks: [{ name: "Asks for codes", quote: "send me the code" }] });
    await attachMatch(r, { texts: ["bro I sent you a code by mistake"] }, async () => LIBRARY);
    expect(r.match.code).toBe("fake_friend_code");
    expect(r.scam_type).toBe("fake_friend_code");
  });

  test("a close match replaces the AI's pick, so the saved type agrees with the screen", async () => {
    const r = result({ scam_type: "ai_phishing_message", claimed_identity: "your son", tricks: [{ name: "Urgency", quote: "now" }, { name: "Secrecy", quote: "don't tell Dad" }] });
    await attachMatch(r, { texts: ["Ma, it's me. I lost my phone, I need money now. Don't tell Dad."], mediaType: "audio" }, async () => LIBRARY);
    expect(r.match.strength).toBe("close");
    expect(r.scam_type).toBe("voice_clone_family");
  });

  test("a possible match keeps the AI's own pick", async () => {
    const r = result({ scam_type: "job_scam" });
    const lib = [{ code: "fake_friend_code", name: "x", explanation: "x", channels: ["message"], who_words: ["bro", "friend"], usual_tricks: [{ name: "Code", words: ["code"] }] }];
    await attachMatch(r, { texts: ["bro, your friend here, the code"] }, async () => lib); // 1 + 1 + 0.75 + 0.5 = 3.25 points
    expect(r.match.strength).toBe("possible");
    expect(r.scam_type).toBe("job_scam");
  });

  test("never throws when the library can't load", async () => {
    const r = result({ scam_type: "job_scam" });
    await attachMatch(r, {}, async () => { throw new Error("database down"); });
    expect(r.match).toBe(null);
  });
});

describe("nameFor (SCRUM-26)", () => {
  test("gives the library name for a code, or null", async () => {
    expect(await nameFor("job_scam", async () => LIBRARY)).toBe("Job scam");
    expect(await nameFor("not_a_type", async () => LIBRARY)).toBe(null);
    expect(await nameFor(null, async () => LIBRARY)).toBe(null);
    expect(await nameFor("job_scam", async () => { throw new Error("db down"); })).toBe(null);
  });
});
