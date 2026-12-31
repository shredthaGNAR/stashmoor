import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize, listCategories, parseRules, formatRules, DEFAULT_RULES } from "../src/lib/categories.js";
import * as ops from "../src/lib/ops.js";

const cat = (lists, rules) => {
  const cats = categorize(lists.map((tags, id) => ({ id, tags })), rules);
  return lists.map((_, id) => cats.get(id));
};

test("built-in rules match whole tags, plurals and hyphenated parts", () => {
  assert.deepEqual(cat([["recipes"], ["recipe"], ["react-hooks"], ["machine-learning"], []]), [
    "Food & drink", "Food & drink", "Development", "AI & data", "Untagged",
  ]);
});

test("singular and plural match without mixing up other words", () => {
  assert.deepEqual(cat([["movie"], ["movies"], ["hobbies"], ["hobby"], ["news"], ["new"]]), ["Entertainment", "Entertainment", "Hobbies", "Hobbies", "News & politics", "Other"]);
});

test("most matching tags win, ties go to the earliest tag", () => {
  assert.deepEqual(cat([["travel", "recipes", "cooking"], ["travel", "recipes"], ["recipes", "travel"]]), ["Food & drink", "Travel", "Food & drink"]);
});

test("unlisted tags become a category once two tabs share them", () => {
  assert.deepEqual(cat([["origami"], ["zzz", "origami"], ["lonely"], ["constructor"]]), ["Origami", "Origami", "Other", "Other"]);
});

test("custom rules replace the built-in ones and match their own name", () => {
  const rules = parseRules("Dinner ideas: recipes, #Slow Cooker\n\nTaxes\ndinner ideas: soup");
  assert.deepEqual(rules, [{ name: "Dinner ideas", tags: ["recipes", "slow-cooker", "soup"] }, { name: "Taxes", tags: [] }]);
  assert.deepEqual(cat([["slow-cooker"], ["taxes"], ["javascript"]], rules), ["Dinner ideas", "Taxes", "Other"]);
  assert.throws(() => parseRules("ok: a\n: b"), /Line 2/);
  assert.deepEqual(cat([["javascript"]], []), ["Other"]);
});

test("rules survive the text editor", () => {
  assert.deepEqual(parseRules(formatRules(null)), DEFAULT_RULES);
});

test("listCategories sorts by size with Other and Untagged last", () => {
  const cats = categorize([["x"], [], [], [], ["travel"], ["food"], ["food"]].map((tags, id) => ({ id, tags })));
  assert.deepEqual(listCategories(cats).map((c) => [c.name, c.count]), [["Food & drink", 2], ["Travel", 1], ["Other", 1], ["Untagged", 3]]);
});

test("search supports category:", () => {
  const s = ops.emptyState();
  ops.addTabs(s, ops.INBOX_ID, [{ url: "https://a.com", tags: ["recipes"] }, { url: "https://b.com", tags: ["css"] }]);
  assert.equal(ops.search(s, "category:food").length, 1);
  assert.equal(ops.search(s, 'cat:"food & drink"').length, 1);
  assert.equal(ops.search(s, "category:css", [{ name: "CSS stuff", tags: ["css"] }]).length, 1);
});

test("tagAndFile moves only Inbox tabs that got their first tags", () => {
  const s = ops.emptyState();
  const session = ops.addGroup(s, "Session");
  const [a, b, c] = ops.addTabs(s, ops.INBOX_ID, [{ url: "https://a.com" }, { url: "https://b.com", tags: ["css"] }, { url: "https://c.com" }]);
  const [d] = ops.addTabs(s, session.id, [{ url: "https://d.com" }]);
  const tag = (tags) => (st) => [a, b, c, d].forEach((t) => ops.addTagsTo(st, t.id, t === c ? ["lonely"] : tags));
  const filed = ops.tagAndFile(s, [a, b, c, d].map((t) => t.id), tag(["javascript"]), null);
  assert.deepEqual(filed, [{ id: a.id, group: "Development" }]);
  assert.equal(b.groupId, ops.INBOX_ID); // already had tags
  assert.equal(c.groupId, ops.INBOX_ID); // no category
  assert.equal(d.groupId, session.id);
  // Dragged back to the Inbox, it stays there when its tags change.
  ops.moveTab(s, a.id, ops.INBOX_ID);
  assert.deepEqual(ops.tagAndFile(s, [a.id], (st) => ops.setTags(st, a.id, ["travel"]), null), []);
});

test("tagAndFile reuses groups by name, after a rename, and across devices", () => {
  const tagOne = (s, url, tag) => {
    const [t] = ops.addTabs(s, ops.INBOX_ID, [{ url }]);
    ops.tagAndFile(s, [t.id], (st) => ops.setTags(st, t.id, [tag]), null);
    return t;
  };
  const s = ops.emptyState();
  const travel = ops.addGroup(s, "travel");
  assert.equal(tagOne(s, "https://t.com", "hiking").groupId, travel.id);
  const dev = tagOne(s, "https://a.com", "css").groupId;
  ops.updateGroup(s, dev, { name: "Code" });
  assert.equal(tagOne(s, "https://b.com", "rust").groupId, dev);
  // A made-up category needs an existing group.
  tagOne(s, "https://o1.com", "origami");
  assert.equal(tagOne(s, "https://o2.com", "origami").groupId, ops.INBOX_ID);
  const origami = ops.addGroup(s, "Origami");
  assert.equal(tagOne(s, "https://o3.com", "origami").groupId, origami.id);
  // Two devices creating the same category group end up with one.
  const x = ops.emptyState();
  const y = ops.emptyState();
  tagOne(x, "https://x.com", "css");
  tagOne(y, "https://y.com", "css");
  const m = ops.merge(x, y);
  assert.equal(Object.values(m.groups).filter((g) => g.name === "Development").length, 1);
  assert.equal(new Set(Object.values(m.tabs).map((t) => t.groupId)).size, 1);
});
