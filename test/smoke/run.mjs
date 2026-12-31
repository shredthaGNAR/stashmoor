// Smoke test: serves the repo, loads each page with the mock API plus the
// background script, exercises the main flows and takes screenshots.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // preinstalled globally or as a devDependency
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
// --chromium runs the same flows with a Chromium-shaped API (chrome.*, contextMenus, no page actions).
const CHROMIUM = process.argv.includes("--chromium");
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) || path.join(root, "test/smoke/out", CHROMIUM ? "chromium" : "firefox");
fs.mkdirSync(out, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": types[path.extname(p)] || "application/octet-stream" }).end(fs.readFileSync(p));
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const mock = fs.readFileSync(path.join(root, "test/smoke/mock-browser.js"), "utf8");

const browser = await chromium.launch();
const errors = [];
async function open(page, file, { width = 1200, height = 800, scheme = "light", init = "" } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${file}: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && errors.push(`${file}: ${m.text()}`));
  p.on("dialog", (d) => d.accept(d.type() === "prompt" ? "Research" : undefined));
  if (CHROMIUM) await p.addInitScript("window.__chromium = true;");
  await p.addInitScript(mock);
  if (init) await p.addInitScript(init);
  // Run the real background script in the same page so messages reach it.
  await p.addInitScript(`window.__bg = import("${base}/src/background.js").then(() => browser.runtime.onInstalled._fire({ reason: "update" }));`);
  await p.goto(`${base}/src/${file}`);
  await p.evaluate(() => window.__bg);
  await p.waitForTimeout(200);
  return p;
}
const check = (cond, msg) => { if (!cond) { errors.push("FAIL: " + msg); console.log("FAIL -", msg); } else console.log("ok -", msg); };

// ---- popup: save flows
let p = await open(null, "popup/popup.html", { width: 380, height: 560 });
await p.click("#save-tab");
await p.waitForTimeout(300);
let st = await p.evaluate(() => browser.storage.local._data().state);
check(Object.keys(st.tabs).length === 1, "popup saves the current tab");
if (CHROMIUM) {
  await p.evaluate(() => browser.tabs.onActivated._fire({ tabId: 1 }));
  await p.waitForTimeout(200);
  check(await p.evaluate(() => window.__badges[1] === "✓"), "toolbar badge marks a saved page (Chromium)");
}
await p.click("#save-window");
await p.waitForTimeout(300);
st = await p.evaluate(() => browser.storage.local._data().state);
check(Object.keys(st.tabs).length === 3, "save window adds the other 2 tabs, skips the duplicate");
await p.evaluate(() => browser.storage.local.set({ settings: { skipDuplicates: false } }));
await p.evaluate(() => browser.commands.onCommand._fire("save-window"));
await p.waitForTimeout(300);
st = await p.evaluate(() => browser.storage.local._data().state);
const session = Object.values(st.groups).find((g) => g.name.startsWith("Session"));
check(session && Object.values(st.tabs).filter((t) => t.groupId === session.id).length === 3, "Alt+Shift+W creates a session group with the window's tabs");
await p.evaluate((id) => browser.runtime.sendMessage({ cmd: "op", name: "deleteGroup", args: [id] }), session.id);
await p.evaluate(() => browser.storage.local.set({ settings: {} }));
await p.waitForTimeout(300);
st = await p.evaluate(() => browser.storage.local._data().state);
await p.fill("#q", "pasta");
await p.waitForTimeout(100);
check((await p.locator("#results li").count()) === 1, "popup search finds a tab");
await p.screenshot({ path: path.join(out, "popup.png") });
const saved = st;

// ---- manager: render, drag and drop, tags, dupes, export/import
p = await open(null, "manager/manager.html#welcome");
await p.evaluate((s) => browser.storage.local.set({ state: s }), saved);
await p.waitForTimeout(300);
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "saveSettings", patch: { autoFile: false } })); // tested on its own below
check(await p.locator("#welcome").isVisible(), "welcome banner shows on first run");
check((await p.locator(".tab").count()) === 3, "manager lists 3 tabs");
// drag the pasta tab from the session to the Inbox via the sidebar
const pasta = Object.values(saved.tabs).find((t) => t.title === "Pasta recipes");
await p.dragAndDrop(`.tab[data-id="${pasta.id}"]`, `.nav-item[data-group="inbox"]`);
await p.waitForTimeout(300);
st = await p.evaluate(() => browser.storage.local._data().state);
check(st.tabs[pasta.id].groupId === "inbox", "drag tab onto sidebar group moves it");
// drag within the inbox: put pasta before the MDN tab
const mdn = Object.values(saved.tabs).find((t) => t.title.startsWith("Web APIs"));
await p.dragAndDrop(`.tab[data-id="${pasta.id}"]`, `.tab[data-id="${mdn.id}"]`);
await p.waitForTimeout(300);
st = await p.evaluate(() => browser.storage.local._data().state);
const inbox = Object.values(st.tabs).filter((t) => t.groupId === "inbox").sort((a, b) => a.order - b.order).map((t) => t.title);
check(inbox[0] === "Pasta recipes", "drag onto a tab reorders (" + inbox.join(", ") + ")");
// tags
await p.hover(`.tab[data-id="${pasta.id}"]`);
await p.click(`.tab[data-id="${pasta.id}"] button[title="Edit tags"]`);
await p.fill(`.tab[data-id="${pasta.id}"] .tag-edit`, "Recipes, food");
await p.press(`.tab[data-id="${pasta.id}"] .tag-edit`, "Enter");
await p.waitForTimeout(300);
st = await p.evaluate(() => browser.storage.local._data().state);
check(st.tabs[pasta.id].tags.join() === "recipes,food", "editing tags saves normalised tags");
await p.locator("#tag-cloud .tag", { hasText: "#recipes" }).click();
await p.waitForTimeout(200);
check((await p.locator(".tab").count()) === 1 && (await p.inputValue("#q")) === "tag:recipes", "tag cloud filters by tag");
await p.fill("#q", "");
await p.waitForTimeout(200);
// categories: worked out from tags, without moving anything
await p.click("#view-categories");
await p.waitForTimeout(200);
check((await p.locator('.category[data-category="Food & drink"] .tab').count()) === 1, "tagged tab lands in its category");
check((await p.locator('.category[data-category="Untagged"] .tab').count()) === 2, "tabs without tags are listed as Untagged");
await p.evaluate((id) => browser.runtime.sendMessage({ cmd: "tagTabs", ids: [id], tags: ["javascript"] }), mdn.id);
await p.waitForTimeout(300);
check((await p.locator('.category[data-category="Development"] .tab').count()) === 1, "a new tag recategorises the tab straight away");
await p.screenshot({ path: path.join(out, "categories.png"), fullPage: true });
await p.click('#category-nav [data-category="Development"]');
await p.waitForTimeout(100);
check((await p.locator(".tab").count()) === 1, "sidebar category narrows the list");
await p.fill("#q", "category:food");
await p.click("#nav-all");
await p.waitForTimeout(200);
check((await p.locator(".tab").count()) === 1, "category: filter works in search");
await p.fill("#q", "");
await p.waitForTimeout(200);
await p.click('.category[data-category="Food & drink"] button:has-text("Move to group")');
await p.waitForTimeout(400);
st = await p.evaluate(() => browser.storage.local._data().state);
check(st.groups[st.tabs[pasta.id].groupId].name === "Food & drink", "a category can be turned into a group");
await p.click("#view-groups");
await p.waitForTimeout(200);
check((await p.evaluate(() => browser.storage.local._data().settings.viewBy)) === "groups", "layout choice is remembered");
// selection + move to new group
await p.click(`.tab[data-id="${mdn.id}"] input[type=checkbox]`);
await p.selectOption("#sel-move", "__new");
await p.waitForTimeout(400);
st = await p.evaluate(() => browser.storage.local._data().state);
check(st.groups[st.tabs[mdn.id].groupId].name === "Research", "move selection to a new group");
// duplicates
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "import", text: "https://github.com/mozilla/web-ext/?utm_source=dup\nhttps://example.org" }));
await p.waitForTimeout(300);
st = await p.evaluate(() => browser.storage.local._data().state);
check(Object.keys(st.tabs).length === 4, "import adds new URL and skips the duplicate");
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "saveSettings", patch: { skipDuplicates: false } }));
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "import", text: "https://github.com/mozilla/web-ext/?utm_source=dup" }));
await p.waitForTimeout(300);
await p.click("#dupes");
check(/1 duplicate/.test(await p.textContent("#dupes-summary")), "duplicates dialog finds 1");
await p.click("#dupes-go");
await p.waitForTimeout(300);
st = await p.evaluate(() => browser.storage.local._data().state);
check(Object.keys(st.tabs).length === 4, "remove duplicates");
// sync pushed something
await p.waitForTimeout(4500);
const sync = await p.evaluate(() => browser.storage.sync._data());
check(sync.meta && sync.meta.chunks >= 1, "state is pushed to storage.sync");
await p.screenshot({ path: path.join(out, "manager.png"), fullPage: true });
const dark = await open(null, "manager/manager.html", { scheme: "dark" });
await dark.evaluate((s) => browser.storage.local.set({ state: s }), st);
await dark.waitForTimeout(300);
await dark.screenshot({ path: path.join(out, "manager-dark.png"), fullPage: true });
const phone = await open(null, "manager/manager.html", { width: 390, height: 844 });
await phone.evaluate((s) => browser.storage.local.set({ state: s }), st);
await phone.waitForTimeout(300);
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
check(!overflow, "manager has no horizontal scroll at phone width");

// ---- sync: second device merges
const dev2 = await open(null, "manager/manager.html");
await dev2.evaluate((items) => browser.storage.sync.set(items), sync);
await dev2.evaluate(() => browser.runtime.sendMessage({ cmd: "syncNow" }));
await dev2.waitForTimeout(300);
const st2 = await dev2.evaluate(() => browser.storage.local._data().state);
check(Object.keys(st2.tabs).length === 4, "second device pulls tabs from sync");

// ---- auto-filing: AI tags a new save, which then leaves the Inbox
p = await open(null, "manager/manager.html", { init: `window.fetch = async (u, o) => {
  const { tabs } = JSON.parse(JSON.parse(o.body).messages[1].content);
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ tags: Object.fromEntries(tabs.map((t) => [t.id, /pasta/.test(t.url) ? ["recipes"] : ["zzz"]])) }) } }] }));
};` });
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "saveSettings", patch: { ai: { apiKey: "sk-test" } } }));
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "saveUrl", url: "https://food.example/pasta", title: "Pasta" }));
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "saveUrl", url: "https://odd.example/", title: "Odd" }));
await p.waitForTimeout(2300);
const groupOf = (title) => p.evaluate((title) => {
  const s = browser.storage.local._data().state;
  return s.groups[Object.values(s.tabs).find((t) => t.title === title).groupId].name;
}, title);
check((await groupOf("Pasta")) === "Food & drink", "a new save files itself once the AI tags it");
check((await groupOf("Odd")) === "Inbox", "a save with no category stays in the Inbox");
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "saveSettings", patch: { ai: { apiKey: "" } } }));
await p.evaluate(() => browser.runtime.sendMessage({ cmd: "saveUrl", url: "https://js.example/", title: "JS" }));
await p.waitForTimeout(200);
await p.hover('.tab:has-text("JS")');
await p.click('.tab:has-text("JS") button[title="Edit tags"]');
await p.fill(".tag-edit", "javascript");
await p.press(".tag-edit", "Enter");
await p.waitForTimeout(300);
check((await groupOf("JS")) === "Development" && /Inbox to Development/.test(await p.textContent(".toast")), "tagging an Inbox tab by hand files it and says where");

// ---- options
p = await open(null, "options/options.html", { width: 900, height: 1100 });
await p.fill("#apiKey", "sk-test");
await p.click("#saveAi");
await p.waitForTimeout(300);
const settings = await p.evaluate(() => browser.storage.local._data().settings);
check(settings.ai.apiKey === "sk-test", "options saves API key locally");
check(!JSON.stringify(await p.evaluate(() => browser.storage.sync._data())).includes("sk-test"), "API key never reaches storage.sync");
check(await p.isChecked("#autoFile"), "auto-filing is on by default");
await p.uncheck("#autoFile");
await p.waitForTimeout(200);
check((await p.evaluate(() => browser.storage.local._data().settings.autoFile)) === false, "auto-filing can be turned off");
await p.check("#autoFile");
await p.fill("#categoryRules", "Pasta night: pasta, recipes\nReading: articles");
await p.click("#saveCategories");
await p.waitForTimeout(300);
check((await p.evaluate(() => browser.storage.local._data().settings.categoryRules)).length === 2, "options saves custom category rules");
await p.click("#resetCategories");
await p.waitForTimeout(300);
check((await p.evaluate(() => browser.storage.local._data().settings.categoryRules)) === null, "options resets to the built-in rules");
await p.screenshot({ path: path.join(out, "options.png"), fullPage: true });
if (!CHROMIUM) {
  // Firefox 140+ data consent: asked for with the host permission, and AI
  // tagging refuses to send anything once the user withdraws it.
  const consentMock = `window.__granted = [];
    browser.permissions.getAll = async () => ({ origins: [], permissions: [], data_collection: window.__granted });
    browser.permissions.request = async (r) => ((window.__req = r), true);`;
  p = await open(null, "options/options.html", { width: 900, height: 1100, init: consentMock });
  await p.evaluate((s) => browser.storage.local.set({ state: s }), st);
  await p.fill("#apiKey", "sk-test");
  await p.click("#saveAi");
  await p.waitForTimeout(300);
  const req = await p.evaluate(() => window.__req);
  check(req?.data_collection?.includes("browsingActivity") && req.origins?.length === 1, "saving a key asks for host access and browsingActivity consent together");
  const refused = await p.evaluate(() => browser.runtime.sendMessage({ cmd: "aiTag", ids: null, onlyUntagged: false }).then((r) => r?.error || "", (e) => String(e)));
  check(/needs your OK/.test(refused), "AI tagging sends nothing without data consent");
}

await browser.close();
server.close();
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`smoke test passed (${CHROMIUM ? "chromium" : "firefox"} API)`);
