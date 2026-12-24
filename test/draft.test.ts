import assert from "node:assert/strict";
import { test } from "node:test";
import { clearDraft, readDraft, writeDraft } from "../app/lib/draft";

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const use = (localStorage: unknown) => Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });

test("a draft comes back for its own page only, until it's cleared", () => {
  use(storage);
  const draft = { base: "abc", body: "text", values: { title: "Neva" }, at: 1 };
  writeDraft("games/Neva", draft);
  assert.deepEqual(readDraft("games/Neva"), draft);
  assert.equal(readDraft("games/Neva/Mask"), null);
  clearDraft("games/Neva");
  assert.equal(readDraft("games/Neva"), null);
});

test("damaged drafts and blocked storage are ignored", () => {
  use(storage);
  for (const bad of ["{", "null", "3", '{"body":"x"}', '{"base":"","body":"x","values":null}']) {
    store.set("draft:games/Neva", bad);
    assert.equal(readDraft("games/Neva"), null, bad);
  }
  const blocked = () => {
    throw new Error("blocked");
  };
  use({ getItem: blocked, setItem: blocked, removeItem: blocked });
  assert.equal(readDraft("games/Neva"), null);
  assert.doesNotThrow(() => writeDraft("games/Neva", { base: "", body: "", values: {}, at: 1 }));
  assert.doesNotThrow(() => clearDraft("games/Neva"));
});
