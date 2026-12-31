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
