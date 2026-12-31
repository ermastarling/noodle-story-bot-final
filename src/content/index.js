import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function loadContentBundle(version = 1) {
  const p = path.join(__dirname, "..", "..", "content", `bundle.v${version}.json`);
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadSettingsCatalog() {
  const p = path.join(__dirname, "..", "..", "content", "settings.catalog.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadStaffContent() {
  const p = path.join(__dirname, "..", "..", "content", "staff.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadUpgradesContent() {
  const p = path.join(__dirname, "..", "..", "content", "upgrades.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadQuestsContent() {
  const p = path.join(__dirname, "..", "..", "content", "quests.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadDailyRewards() {
  const p = path.join(__dirname, "..", "..", "content", "daily.rewards.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadBadgesContent() {
  const p = path.join(__dirname, "..", "..", "content", "badges.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadCollectionsContent() {
  const p = path.join(__dirname, "..", "..", "content", "collections.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadCountingRewardsContent() {
  const p = path.join(__dirname, "..", "..", "content", "counting.rewards.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadAchievementsContent() {
  const p = path.join(__dirname, "..", "..", "content", "achievements.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadWorkPingContent() {
  const p = path.join(__dirname, "..", "..", "content", "work-ping.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadGiveawaysContent() {
  const p = path.join(__dirname, "..", "..", "content", "giveaways.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function parseGameUpdatesMarkdown(text) {
  const updates = [];
  const block = /^---\r?\nid:[ \t]*(.*)\r?\ntitle:[ \t]*(.*)\r?\nrollout_summary:[ \t]*(true|false)[ \t]*\r?\n---\r?\n([\s\S]*?)(?=\r?\n---\r?\nid:|(?![\s\S]))/gm;
  for (const match of String(text).matchAll(block)) {
    updates.push({
      id: match[1].trim(),
      title: match[2].trim(),
      rollout_summary: match[3] === "true",
      body: match[4].replace(/\r\n/g, "\n").trim()
    });
  }
  return { version: 1, updates };
}

export function loadGameUpdatesContent() {
  const p = path.join(__dirname, "..", "..", "content", "game-updates.md");
  return parseGameUpdatesMarkdown(fs.readFileSync(p, "utf-8"));
}

export function loadUpdateGiftsContent() {
  const p = path.join(__dirname, "..", "..", "content", "update-gifts.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadSpecializationsContent() {
  const p = path.join(__dirname, "..", "..", "content", "specializations.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadDecorContent() {
  const p = path.join(__dirname, "..", "..", "content", "decor.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadDecorSetsContent() {
  const p = path.join(__dirname, "..", "..", "content", "decor.sets.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadEventsContent() {
  const p = path.join(__dirname, "..", "..", "content", "events.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

export function loadSpecialsContent() {
  const p = path.join(__dirname, "..", "..", "content", "specials.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

let newsContentCache = null;

export function loadNewsContent() {
  if (newsContentCache) {
    return newsContentCache;
  }
  const p = path.join(__dirname, "..", "..", "content", "news.json");
  newsContentCache = JSON.parse(fs.readFileSync(p, "utf-8"));
  return newsContentCache;
}
