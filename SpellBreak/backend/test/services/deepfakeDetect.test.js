// SCRUM-55: unit tests for detectDeepfake with a fake provider and a fake cache (no API calls).
const { createDetector, levelOf, frameScore } = require("../../services/deepfake/detect");

const frame = (position, byte) => ({ position, buffer: Buffer.from([byte, byte, byte]), mimetype: "image/jpeg" });

// Fake provider: the score is taken from the frame's first byte (0-255 -> 0-1)
function fakeClient({ failOn = [], notConfigured = false } = {}) {
  const calls = [];
  return {
    provider: "fake",
    calls,
    async checkImage({ buffer }) {
      calls.push(buffer[0]);
      if (notConfigured) {
        const err = new Error("missing keys");
        err.name = "DeepfakeNotConfiguredError";
        throw err;
      }
      if (failOn.includes(buffer[0])) throw new Error("provider down");
      return { deepfake: buffer[0] / 255, aiGenerated: 0.05, operations: 5 };
    },
  };
}

function fakeCache() {
  const store = new Map();
  return { store, async get(h) { return store.get(h) || null; }, async set(h, p, r) { store.set(h, r); } };
}

describe("levels", () => {
  test("scores map to high / medium / low / couldn't check", () => {
    expect(levelOf(0.9)).toBe("high");
    expect(levelOf(0.7)).toBe("high");
    expect(levelOf(0.5)).toBe("medium");
    expect(levelOf(0.1)).toBe("low");
    expect(levelOf(null)).toBe("couldnt_check");
  });

  test("a frame's score is the stronger of 'face swapped' and 'made by AI'", () => {
    expect(frameScore({ deepfake: 0.2, aiGenerated: 0.9 })).toBe(0.9);
    expect(frameScore({ deepfake: null, aiGenerated: 0.3 })).toBe(0.3);
    expect(frameScore({ deepfake: null, aiGenerated: null })).toBeNull();
  });
});

describe("video frames", () => {
  test("the most suspicious frame decides the video score", async () => {
    const detect = createDetector({ client: fakeClient(), gapMs: 0 });
    const r = await detect({ frames: [frame(0, 25), frame(2, 230), frame(4, 100)], fileHash: "a" });
    expect(r.frames).toHaveLength(3);
    expect(r.videoScore).toBeGreaterThan(0.89);
    expect(r.videoLevel).toBe("high");
    expect(r.frames[1].level).toBe("high");
    expect(r.frames[0].level).toBe("low");
  });

  test("one failed frame doesn't stop the others", async () => {
    const detect = createDetector({ client: fakeClient({ failOn: [100] }), gapMs: 0 });
    const r = await detect({ frames: [frame(0, 100), frame(2, 200)], fileHash: "b" });
    expect(r.frames[0].level).toBe("couldnt_check");
    expect(r.frames[1].level).toBe("high");
    expect(r.videoLevel).toBe("high");
    expect(r.note).toMatch(/some frames/);
  });

  test("a provider failure never throws: it says it couldn't check", async () => {
    const detect = createDetector({ client: fakeClient({ failOn: [50, 60] }), gapMs: 0 });
    const r = await detect({ frames: [frame(0, 50), frame(2, 60)], fileHash: "c" });
    expect(r.videoScore).toBeNull();
    expect(r.videoLevel).toBe("couldnt_check");
    expect(r.note).toMatch(/couldn't check this file/);
  });

  test("with no API keys it stops after the first frame and explains why", async () => {
    const client = fakeClient({ notConfigured: true });
    const detect = createDetector({ client, gapMs: 0 });
    const r = await detect({ frames: [frame(0, 10), frame(2, 20), frame(4, 30)], fileHash: "d" });
    expect(client.calls).toHaveLength(1);
    expect(r.videoLevel).toBe("couldnt_check");
    expect(r.note).toMatch(/isn't set up/);
  });
});

describe("cache", () => {
  test("the same file is only sent to the provider once", async () => {
    const client = fakeClient();
    const cache = fakeCache();
    const detect = createDetector({ client, cache, gapMs: 0 });
    const first = await detect({ frames: [frame(0, 200)], fileHash: "same-file" });
    const second = await detect({ frames: [frame(0, 200)], fileHash: "same-file" });
    expect(client.calls).toHaveLength(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.videoScore).toBe(first.videoScore);
  });

  test("a failed scan is not cached, so it is tried again next time", async () => {
    const cache = fakeCache();
    const detect = createDetector({ client: fakeClient({ failOn: [70] }), cache, gapMs: 0 });
    await detect({ frames: [frame(0, 70)], fileHash: "flaky" });
    expect(cache.store.has("flaky")).toBe(false);
  });

  test("a broken cache doesn't stop the scan", async () => {
    const brokenCache = { async get() { throw new Error("db down"); }, async set() { throw new Error("db down"); } };
    const detect = createDetector({ client: fakeClient(), cache: brokenCache, gapMs: 0 });
    const r = await detect({ frames: [frame(0, 210)], fileHash: "e" });
    expect(r.videoLevel).toBe("high");
  });
});

describe("images and voice", () => {
  test("a single image gets an image score", async () => {
    const detect = createDetector({ client: fakeClient(), gapMs: 0 });
    const r = await detect({ image: { buffer: Buffer.from([20, 20]), mimetype: "image/png" } });
    expect(r.imageLevel).toBe("low");
    expect(r.videoLevel).toBe("couldnt_check");
  });

  test("voice is 'couldn't check' until the voice model exists (SCRUM-57)", async () => {
    const detect = createDetector({ client: fakeClient(), gapMs: 0 });
    const r = await detect({ frames: [frame(0, 30)], audioPath: "call.mp3", fileHash: "f" });
    expect(r.voiceScore).toBeNull();
    expect(r.voiceLevel).toBe("couldnt_check");
  });

  test("nothing to scan returns a clear note", async () => {
    const detect = createDetector({ client: fakeClient(), gapMs: 0 });
    const r = await detect({});
    expect(r.note).toBe("Nothing to scan.");
  });
});
