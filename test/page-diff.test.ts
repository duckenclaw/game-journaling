import assert from "node:assert/strict";
import { test } from "node:test";
import { carryOver, pageDiff } from "../src/proposals/page-diff.js";

test("shows which words changed in a long line", () => {
  const [lines] = pageDiff("# A\nJump twice in the air.\n", "# A\nJump once in the air.\n")!;
  assert.deepEqual(lines.map((l) => l.kind), ["same", "old", "new"]);
  assert.deepEqual(lines[1].parts.filter((p) => p.changed).map((p) => p.text), ["twice"]);
  assert.deepEqual(lines[2].parts.filter((p) => p.changed).map((p) => p.text), ["once"]);
});

test("line endings aren't a change", () => assert.deepEqual(pageDiff("a\r\nb\r\n", "a\nb\n"), []));

const page = "one\n2\n3\n4\n5\n6\n7\n8\nnine\n";
test("a change moves onto a newer page unless both touched the same place", () => {
  assert.equal(carryOver(page, page.replace("one", "ONE"), page.replace("nine", "NINE")), "ONE\n2\n3\n4\n5\n6\n7\n8\nNINE\n");
  assert.equal(carryOver(page, page.replace("one", "ONE"), page.replace("one", "uno")), null);
});
