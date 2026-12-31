// Automatic categories: broad topics worked out from the tags on each saved
// tab. Nothing is stored on the tab, so categories follow tag edits, AI
// tagging and sync by themselves, and never move a tab out of its group.
// Pure functions, unit-tested with plain Node.

export const OTHER = "Other";
export const UNTAGGED = "Untagged";

const PALETTE = ["#5b8def", "#30a46c", "#f5a524", "#8e4ec6", "#12a594", "#e93d82", "#e5484d", "#b7791f"];
const GREY = "#6e6e80";

// The starting rules. Users can replace them in settings.
export const DEFAULT_RULES = [
  { name: "Development", tags: "development, programming, coding, code, javascript, typescript, python, rust, golang, java, css, html, react, nodejs, api, github, git, web-development, webdev, software, software-engineering, devops, docker, kubernetes, linux, database, sql, open-source, browser-extension, documentation, debugging, testing" },
  { name: "AI & data", tags: "ai, artificial-intelligence, machine-learning, deep-learning, llm, chatgpt, openai, data, data-science, analytics, statistics" },
  { name: "Design", tags: "design, ui, ux, web-design, typography, fonts, icons, color, figma, illustration, photography, architecture" },
  { name: "Work & productivity", tags: "work, productivity, business, career, jobs, management, marketing, startup, meeting, project-management" },
  { name: "Money", tags: "money, finance, personal-finance, banking, investing, stocks, crypto, bitcoin, taxes, budget, insurance, economics" },
  { name: "News & politics", tags: "news, politics, world, government, law, elections, journalism" },
  { name: "Science & learning", tags: "science, learning, education, course, tutorial, research, physics, biology, chemistry, math, mathematics, space, astronomy, history, language, university" },
  { name: "Food & drink", tags: "food, recipe, cooking, baking, restaurant, coffee, drinks, cocktail, wine, beer" },
  { name: "Health & fitness", tags: "health, fitness, exercise, workout, nutrition, medicine, medical, mental-health, running, yoga, sleep" },
  { name: "Travel", tags: "travel, flights, hotel, trip, vacation, maps, hiking, camping" },
  { name: "Shopping", tags: "shopping, deals, products, reviews, amazon, ebay, fashion, clothing" },
  { name: "Entertainment", tags: "entertainment, video, movies, film, tv, music, podcast, books, anime, comics, streaming, youtube, humor" },
  { name: "Games", tags: "games, gaming, video-games, steam, nintendo, playstation, xbox, board-games" },
  { name: "Tech & gadgets", tags: "technology, tech, hardware, gadgets, android, ios, windows, macos, phone, laptop, smart-home, security, privacy, networking, electronics" },
  { name: "Home & DIY", tags: "home, diy, garden, gardening, furniture, home-improvement, woodworking, crafts, cars, pets" },
  { name: "Social", tags: "social, social-media, reddit, forum, community, twitter, facebook, instagram, discord" },
  { name: "Sports", tags: "sports, football, soccer, basketball, baseball, tennis, golf, cycling, hockey, formula-1" },
].map((r) => ({ name: r.name, tags: r.tags.split(", ") }));

// "Recipes", "#recipe" and "recipe" compare equal. Only used for matching.
const slug = (s) => String(s).trim().toLowerCase().replace(/^#/, "").replace(/\s*&\s*|\s+/g, "-");
const stem = (s) => (s.length > 3 && s !== "news" ? s.replace(/([^s])s$/, "$1").replace(/ie$/, "y") : s);
const norm = (s) => stem(slug(s));

const rulesOrDefault = (rules) => (Array.isArray(rules) ? rules : DEFAULT_RULES);

export const isRuleCategory = (name, rules) => rulesOrDefault(rules).some((r) => r.name === name);

// Work out every tab's category. Returns Map(tabId -> category name).
//
// 1. Each tag votes for the rules that list it (2 points for the whole tag, 1
//    for a hyphenated part, so "react-hooks" counts towards "react"). Most
//    points wins; a tie goes to the tab's earliest matching tag.
// 2. With no matching rule, the tab's most used tag becomes the category if at
//    least two such tabs share it. Otherwise it is "Other".
export function categorize(tabs, rules) {
  const index = new Map(); // normalised tag -> [rule names]
  for (const r of rulesOrDefault(rules)) {
    for (const key of new Set([r.name, ...r.tags].map(norm))) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(r.name);
    }
  }
  const out = new Map();
  const leftover = [];
  for (const t of tabs) {
    if (!t.tags?.length) out.set(t.id, UNTAGGED);
    else {
      const name = byRules(t.tags, index);
      if (name) out.set(t.id, name);
      else leftover.push(t);
    }
  }
  const counts = new Map();
  for (const t of leftover) for (const k of new Set(t.tags.map(norm))) counts.set(k, (counts.get(k) || 0) + 1);
  const labels = new Map(); // one label per normalised tag, so recipe/recipes don't split
  for (const t of leftover) {
    let best = null;
    for (const tag of t.tags) if (!best || counts.get(norm(tag)) > counts.get(norm(best))) best = tag;
    const key = norm(best);
    if (counts.get(key) < 2) out.set(t.id, OTHER);
    else {
      if (!labels.has(key)) labels.set(key, titleCase(best));
      out.set(t.id, labels.get(key));
    }
  }
  return out;
}

function byRules(tags, index) {
  const scores = new Map(); // insertion order = earliest matching tag first
  const vote = (key, points) => {
    for (const name of index.get(key) || []) scores.set(name, (scores.get(name) || 0) + points);
  };
  for (const tag of tags) {
    const key = norm(tag);
    if (index.has(key)) vote(key, 2);
    else if (key.includes("-")) for (const part of new Set(key.split("-").map(stem))) vote(part, 1);
  }
  let best = null;
  for (const [name, n] of scores) if (best === null || n > scores.get(best)) best = name;
  return best;
}

function titleCase(tag) {
  const s = tag.replace(/-/g, " ");
  return s[0].toUpperCase() + s.slice(1);
}

// Categories that have tabs, biggest first, with Other and Untagged last.
// Returns [{ name, color, count }].
export function listCategories(cats, rules) {
  const counts = new Map();
  for (const name of cats.values()) counts.set(name, (counts.get(name) || 0) + 1);
  const names = rulesOrDefault(rules).map((r) => r.name);
  const rank = (n) => (n === UNTAGGED ? 2 : n === OTHER ? 1 : 0);
  return [...counts]
    .map(([name, count]) => ({ name, count, color: colorOf(name, names) }))
    .sort((a, b) => rank(a.name) - rank(b.name) || b.count - a.count || a.name.localeCompare(b.name));
}

function colorOf(name, ruleNames) {
  if (name === OTHER || name === UNTAGGED) return GREY;
  const i = ruleNames.indexOf(name);
  const n = i >= 0 ? i : [...name].reduce((a, c) => a + c.charCodeAt(0), 0);
  return PALETTE[n % PALETTE.length];
}

// ---------- editing rules as text ("Name: tag, tag" per line) ----------

export function formatRules(rules) {
  return rulesOrDefault(rules).map((r) => `${r.name}: ${r.tags.join(", ")}`).join("\n");
}

export function parseRules(text) {
  const byName = new Map();
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const at = line.indexOf(":");
    const name = (at === -1 ? line : line.slice(0, at)).trim().slice(0, 60);
    if (!name) throw new Error(`Line ${i + 1} needs a category name before the colon`);
    const tags = at === -1 ? [] : line.slice(at + 1).split(",").map(slug).filter(Boolean);
    const key = name.toLowerCase();
    const rule = byName.get(key) || { name, tags: [] };
    rule.tags = [...new Set([...rule.tags, ...tags])];
    byName.set(key, rule);
  });
  return [...byName.values()];
}
