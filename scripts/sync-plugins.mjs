/**
 * 自动扫描 Lwn666/loon-plugins 仓库里所有 .plugin 文件（单仓库多插件），
 * 生成按 0-9 / A-Z 拼音首字母排序的 data/plugins.json。
 *
 * 运行环境：Node.js 20+（零第三方依赖）
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OWNER = process.env.GITHUB_OWNER || "Lwn666";
const REPO = process.env.GITHUB_REPO || "loon-plugins";
const BRANCH = process.env.GITHUB_BRANCH || "main";
const TOKEN = process.env.GITHUB_TOKEN || "";
const SITE_URL = process.env.SITE_URL || `https://${OWNER.toLowerCase()}.github.io/plugins/`;

const CATEGORY_LABELS = {
  sign: "签到",
  adblock: "去广告",
  rewrite: "重写",
  script: "脚本",
  video: "视频",
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = path.resolve(__dirname, "../data/plugins.json");

const apiHeaders = {
  "User-Agent": `${OWNER}-plugins-sync`,
  Accept: "application/vnd.github+json",
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
};

const pinyinCollator = new Intl.Collator("zh-Hans-CN-u-co-pinyin", {
  numeric: true,
  sensitivity: "base",
});

const PINYIN_BOUNDARIES = [
  ["A", "阿"], ["B", "芭"], ["C", "擦"], ["D", "搭"], ["E", "蛾"],
  ["F", "发"], ["G", "噶"], ["H", "哈"], ["J", "击"], ["K", "喀"],
  ["L", "垃"], ["M", "妈"], ["N", "拿"], ["O", "哦"], ["P", "啪"],
  ["Q", "期"], ["R", "然"], ["S", "撒"], ["T", "塌"], ["W", "挖"],
  ["X", "昔"], ["Y", "压"], ["Z", "匝"],
];

function getInitialGroup(name) {
  const first = (name || "").trim()[0] || "";
  if (!first) return "#";
  if (/[a-zA-Z]/.test(first)) return first.toUpperCase();
  if (/[\u4e00-\u9fff]/.test(first)) {
    for (let i = PINYIN_BOUNDARIES.length - 1; i >= 0; i--) {
      if (pinyinCollator.compare(first, PINYIN_BOUNDARIES[i][1]) >= 0) {
        return PINYIN_BOUNDARIES[i][0];
      }
    }
    return "A";
  }
  return "#";
}

function comparePlugins(a, b) {
  const ga = getInitialGroup(a.name || a.repo);
  const gb = getInitialGroup(b.name || b.repo);
  const ra = ga === "#" ? 999 : ga.charCodeAt(0);
  const rb = gb === "#" ? 999 : gb.charCodeAt(0);
  if (ra !== rb) return ra - rb;
  return pinyinCollator.compare(a.name || a.repo, b.name || b.repo);
}

function encodePathSegments(filePath) {
  return filePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: apiHeaders });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

function parsePluginContent(content) {
  const meta = {};
  const args = [];
  const mitm = new Set();
  let section = "";

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const metaMatch = line.match(/^#!([a-zA-Z0-9_-]+)\s*=\s*(.*)$/);
    if (metaMatch) {
      meta[metaMatch[1].toLowerCase()] = metaMatch[2].trim();
      continue;
    }

    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim().toLowerCase();
      continue;
    }

    if (line.startsWith("#") || line.startsWith(";")) continue;

    if (section === "argument") {
      const m = line.match(/^([^=\s]+)\s*=\s*(.+)$/);
      if (m) {
        const key = m[1].trim();
        const rest = m[2].trim();
        const parts = rest.split(",");
        const type = (parts[0] || "").trim();
        const defVal = (parts[1] || "").trim();
        const tagMatch = rest.match(/tag\s*=\s*([^,]+)/);
        const descMatch = rest.match(/desc\s*=\s*(.+)$/);
        args.push({
          key,
          type,
          default: defVal,
          tag: tagMatch ? tagMatch[1].trim() : "",
          desc: descMatch ? descMatch[1].trim() : "",
        });
      }
    } else if (section === "mitm") {
      const m = line.match(/^hostname\s*=\s*(.+)$/i);
      if (m) {
        for (const host of m[1].split(",")) {
          const clean = host.trim();
          if (clean && clean !== "%APPEND%") mitm.add(clean);
        }
      }
    }
  }

  return { meta, args, mitm: Array.from(mitm) };
}

function normalizeAuthor(raw) {
  const v = (raw || "").trim();
  if (!v) return OWNER;
  if (/minis/i.test(v)) return "Minis";
  if (new RegExp(OWNER, "i").test(v)) return OWNER;
  // 原始作者署名里可能带占位符或括号说明，统一取第一段可读文本
  const first = v.split(/[（(]/)[0].trim();
  if (!first || /\{\{.*\}\}/.test(first)) return OWNER;
  return first;
}

async function fetchLastCommitDate(repo, filePath, fallback) {
  try {
    const commits = await fetchJson(
      `https://api.github.com/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(repo)}/commits?path=${encodeURIComponent(filePath)}&per_page=1`
    );
    if (Array.isArray(commits) && commits[0]?.commit?.committer?.date) {
      return commits[0].commit.committer.date;
    }
  } catch {
    // fall through
  }
  return fallback;
}

async function main() {
  console.log(`Scanning ${OWNER}/${REPO}@${BRANCH} for .plugin files...`);

  const repoInfo = await fetchJson(
    `https://api.github.com/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPO)}`
  );
  const tree = await fetchJson(
    `https://api.github.com/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPO)}/git/trees/${encodeURIComponent(BRANCH)}?recursive=1`
  );

  const allFiles = (tree.tree || []).filter((item) => item.type === "blob").map((item) => item.path);
  const pluginFiles = allFiles
    .filter((f) => f.toLowerCase().endsWith(".plugin"))
    .sort();

  console.log(`Found ${pluginFiles.length} plugin file(s).`);
  const rawBase = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BRANCH}`;
  const repoUrl = repoInfo.html_url || `https://github.com/${OWNER}/${REPO}`;
  const plugins = [];

  for (const pluginFile of pluginFiles) {
    const folder = pluginFile.includes("/") ? pluginFile.slice(0, pluginFile.lastIndexOf("/")) : "";
    const pluginBase = pluginFile.split("/").pop().replace(/\.plugin$/i, "");

    const pluginUrl = `${rawBase}/${encodePathSegments(pluginFile)}`;
    const rawRes = await fetch(pluginUrl, { headers: { "User-Agent": `${OWNER}-plugins-sync` } });
    if (!rawRes.ok) {
      console.warn(`Failed to fetch ${pluginUrl}: HTTP ${rawRes.status}`);
      continue;
    }

    const content = await rawRes.text();
    const { meta, args, mitm } = parsePluginContent(content);

    const folderFiles = folder
      ? allFiles
          .filter((f) => f.startsWith(`${folder}/`))
          .map((f) => f.slice(folder.length + 1))
      : allFiles;

    const updatedAt = await fetchLastCommitDate(REPO, pluginFile, repoInfo.pushed_at);
    const homepage = meta.homepage || `${repoUrl}/blob/${BRANCH}/${encodePathSegments(pluginFile)}`;

    plugins.push({
      id: pluginBase,
      repo: REPO,
      folder,
      repoUrl,
      branch: BRANCH,
      name: meta.name || pluginBase,
      desc: meta.desc || "",
      author: normalizeAuthor(meta.author),
      icon: meta.icon || "",
      tag: meta.tag || CATEGORY_LABELS[(meta.category || "").toLowerCase()] || "Loon 插件",
      homepage,
      loonVersion: meta.loon_version || "",
      appVersion: "",
      original: meta.original || "",
      updatedAt,
      tgPostUrl: "",
      clients: ["loon"],
      urls: {
        loon: pluginUrl,
        surge: null,
        qx: null,
        list: null,
      },
      files: folderFiles,
      arguments: args,
      mitm,
    });
  }

  plugins.sort(comparePlugins);

  if (fs.existsSync(OUTPUT_PATH)) {
    try {
      const existing = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8"));
      if (JSON.stringify(existing.plugins) === JSON.stringify(plugins)) {
        console.log(`No plugin changes detected (${plugins.length} plugins).`);
        return;
      }
    } catch {
      // Rewrite if existing file is unreadable
    }
  }

  const output = {
    generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    owner: OWNER,
    site: SITE_URL,
    count: plugins.length,
    plugins,
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2) + "\n", "utf8");
  console.log(`Updated ${OUTPUT_PATH} with ${plugins.length} plugins.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
