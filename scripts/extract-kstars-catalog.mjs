#!/usr/bin/env node
/**
 * Extract the complete OpenNGC deep-sky catalog (Messier + NGC + IC) from a
 * local KStars source tree (OpenNGC.kscat + cnames.dat + po/zh_CN/kstars.po),
 * resolve constellations via astronomy-engine, and emit compact JSON at
 * src/data/openngc.json.
 *
 * Usage:
 *   node scripts/extract-kstars-catalog.mjs [/path/to/kstars]
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Constellation } from "astronomy-engine";

const kstarsDir = process.argv[2] || "/Users/ning/dev/kstars";
const dbPath = path.join(kstarsDir, "kstars/data/OpenNGC.kscat");
const cnamesPath = path.join(kstarsDir, "kstars/data/cnames.dat");
const poPath = path.join(kstarsDir, "po/zh_CN/kstars.po");
const outPath = path.resolve("src/data/openngc.json");

// KStars SkyObject::TYPE -> Chinese label
const KSTARS_TYPE_MAP = new Map([
  [0, "恒星"],
  [3, "疏散星团"],
  [4, "球状星团"],
  [5, "发射星云"],
  [6, "行星状星云"],
  [7, "超新星遗迹"],
  [8, "星系"],
  [13, "星群"],
  [14, "星系团"],
  [17, "双/聚星"],
  [255, "深空天体"],
]);

// Curated Chinese names for Messier and well-known NGC/IC objects
const ZH_NAMES = {
  M1: "蟹状星云",
  M2: "宝瓶座球状星团",
  M3: "猎犬座球状星团",
  M4: "天蝎座球状星团",
  M5: "巨蛇座球状星团",
  M6: "蝴蝶星团",
  M7: "托勒密星团",
  M8: "礁湖星云",
  M11: "野鸭星团",
  M13: "武仙座球状星团",
  M15: "飞马座球状星团",
  M16: "鹰状星云 (创生之柱)",
  M17: "奥米茄星云 (天鹅星云)",
  M20: "三叶星云",
  M22: "人马座大球状星团",
  M24: "人马座恒星云",
  M27: "哑铃星云",
  M31: "仙女座大星系",
  M32: "仙女座矮椭圆星系",
  M33: "三角座星系",
  M35: "双子座疏散星团",
  M36: "风车疏散星团",
  M37: "御夫座大疏散星团",
  M38: "海星疏散星团",
  M40: "温内克4双星",
  M41: "小蜂巢星团",
  M42: "猎户座大星云",
  M43: "德梅兰星云",
  M44: "鬼星团 (蜂巢)",
  M45: "昴星团 (七姊妹)",
  M46: "船尾座疏散星团",
  M49: "室女座大椭圆星系",
  M50: "心形疏散星团",
  M51: "涡状星系",
  M53: "后发座球状星团",
  M57: "环状星云",
  M63: "向日葵星系",
  M64: "黑眼星系",
  M65: "狮子座三重星系 (M65)",
  M66: "狮子座三重星系 (M66)",
  M67: "眼镜王蛇星团",
  M74: "幻影星系",
  M76: "小哑铃星云",
  M77: "鲸鱼座A星系",
  M78: "猎户座反射星云",
  M81: "波德星系",
  M82: "雪茄星系",
  M83: "南风车星系",
  M84: "室女座透镜星系",
  M86: "室女座大透镜星系",
  M87: "室女座A星系",
  M92: "武仙座次亮球状星团",
  M94: "鳄眼星系",
  M97: "猫头鹰星云",
  M99: "后发座风车星系",
  M100: "镜子星系",
  M101: "风车星系",
  M104: "草帽星系",
  M106: "猎犬座螺旋星系",
  M108: "冲浪板星系",
  M109: "真空吸尘器星系",
  M110: "仙女座伴星系",
  "NGC 104": "杜鹃座47",
  "NGC 253": "玉夫座星系 (银币星系)",
  "NGC 281": "吃豆人星云",
  "NGC 457": "猫头鹰星团 (ET星团)",
  "NGC 869": "英仙座双星团 (h Per)",
  "NGC 884": "英仙座双星团 (χ Per)",
  "NGC 891": "银片星系",
  "NGC 1499": "加利福尼亚星云",
  "NGC 1977": "跑步者星云",
  "NGC 2024": "火焰星云",
  "NGC 2070": "狼蛛星云",
  "NGC 2174": "猴头星云",
  "NGC 2237": "玫瑰星云 (星云主体)",
  "NGC 2244": "玫瑰星云",
  "NGC 2264": "圣诞树星团 & 狐皮星云",
  "NGC 2359": "雷神头盔星云",
  "NGC 2392": "爱斯基摩星云 (小丑脸)",
  "NGC 2403": "鹿豹座螺旋星系",
  "NGC 2903": "狮子座棒旋星系",
  "NGC 3132": "八裂星云 (南环状星云)",
  "NGC 3242": "木星鬼魂星云",
  "NGC 3372": "船底座大星云",
  "NGC 3628": "汉堡星系",
  "NGC 4038": "触须星系",
  "NGC 4565": "针状星系",
  "NGC 4631": "鲸鱼星系",
  "NGC 4755": "珠宝盒星团",
  "NGC 5128": "半人马座A星系",
  "NGC 5139": "半人马座ω星团",
  "NGC 5866": "纺锤星系 (M102)",
  "NGC 6302": "蝴蝶星云 (臭虫星云)",
  "NGC 6334": "猫爪星云",
  "NGC 6357": "龙虾星云",
  "NGC 6543": "猫眼星云",
  "NGC 6720": "环状星云",
  "NGC 6826": "眨眼行星状星云",
  "NGC 6888": "新月星云",
  "NGC 6946": "烟花星系",
  "NGC 6960": "西面纱星云 (女巫扫帚)",
  "NGC 6992": "东面纱星云",
  "NGC 6995": "面纱星云东弧",
  "NGC 7000": "北美洲星云",
  "NGC 7009": "土星星云",
  "NGC 7023": "鸢尾花星云",
  "NGC 7293": "螺旋星云 (上帝之眼)",
  "NGC 7317": "斯蒂芬五重星系",
  "NGC 7331": "鹿舔星系",
  "NGC 7380": "巫师星云",
  "NGC 7635": "气泡星云",
  "NGC 7662": "蓝雪球星云",
  "NGC 7789": "卡罗琳的玫瑰星团",
  "IC 405": "火焰星云 (御夫座)",
  "IC 410": "蝌蚪星云",
  "IC 434": "马头星云",
  "IC 443": "水母星云",
  "IC 1396": "象鼻星云",
  "IC 1805": "心脏星云",
  "IC 1848": "灵魂星云",
  "IC 2118": "女巫头星云",
  "IC 2177": "海鸥星云",
  "IC 2944": "奔跑的鸡星云",
  "IC 5070": "鹈鹕星云",
  "IC 5146": "茧星云",
};

function loadConstellationZh() {
  const symToEn = new Map();
  for (const raw of fs.readFileSync(cnamesPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("C ")) continue;
    const m = line.match(/^[0-9+-]{13}([A-Za-z]{3})\s+(.+)$/);
    if (m) symToEn.set(m[1], m[2].trim().toUpperCase());
  }

  const enToZh = new Map();
  const po = fs.readFileSync(poPath, "utf8");
  for (const block of po.split("\n\n")) {
    if (!block.includes('msgctxt "Constellation name (optional)"')) continue;
    const mi = block.match(/msgid "([^"]+)"/);
    const ms = block.match(/msgstr "([^"]+)"/);
    if (mi && ms && ms[1]) enToZh.set(mi[1].toUpperCase(), ms[1]);
  }

  const symToZh = new Map();
  for (const [sym, en] of symToEn.entries()) {
    symToZh.set(sym, enToZh.get(en) || en);
  }
  // Fix KStars zh_CN translation inaccuracies to standard IAU Chinese constellation names
  symToZh.set("Cen", "半人马座");
  symToZh.set("Sgr", "人马座");
  symToZh.set("Lup", "豺狼座");
  symToZh.set("Cha", "蝘蜓座");
  symToZh.set("Tri", "三角座");
  symToZh.set("Cap", "摩羯座");
  // Serpens Caput / Cauda both share "Ser" in astronomy-engine
  symToZh.set("Ser", "巨蛇座");
  return symToZh;
}

function normalizeCode(rawName) {
  const trimmed = rawName.trim().replace(/\s+/g, " ");
  if (/^M \d+$/i.test(trimmed)) return trimmed.replace(/\s+/g, "").toUpperCase();
  if (/^(NGC|IC) \d+/i.test(trimmed)) return trimmed.toUpperCase();
  return trimmed;
}

function normalizeCatalogRef(token) {
  const t = token.trim().replace(/\s+/g, " ");
  if (/^M\s*\d+$/i.test(t)) return t.replace(/\s+/g, "").toUpperCase();
  const ngc = t.match(/^(NGC|IC)\s*0*(\d+[A-Z]?)$/i);
  if (ngc) return `${ngc[1].toUpperCase()} ${ngc[2].toUpperCase()}`;
  return t;
}

const NOISE_PREFIX_RE = /^(PGC|UGC|MCG|CGCG|ESO|IRAS|2MASX|LEDA|HIP|HD|SAO|Mrk|Arp|VV|HCG|PK|PN|Hen|Wray|ESO-LV|KUG|UM|SBS|KAZ|Zw|II Zw|III Zw|IV Zw|V Zw|VII Zw|VIII Zw|C|LBN|LDN|Sh2|Ced|RCW|Gum|B|Cr|Mel|Tr|St|Be|Ru|Do|Biur|Cz|Haf|King|Basel|Lynga|Pismis|vdB|Westerlund|Abell)\b/i;

function parseLongName(longName, code) {
  if (!longName || !longName.trim()) return { englishName: null, aliases: [] };
  const parts = longName
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  let englishName = null;
  const aliases = [];
  const seen = new Set([code.toUpperCase()]);

  for (const part of parts) {
    const norm = normalizeCatalogRef(part);
    const key = norm.toUpperCase();
    if (seen.has(key)) continue;

    const isCatalog = /^(M\d+|(NGC|IC) \d+[A-Z]?)$/i.test(norm);
    if (isCatalog) {
      seen.add(key);
      aliases.push(norm);
      continue;
    }
    if (NOISE_PREFIX_RE.test(part)) continue;

    seen.add(key);
    if (!englishName) englishName = part;
    aliases.push(part);
  }
  return { englishName, aliases };
}

function sortKey(code) {
  const m = code.match(/^M(\d+)$/);
  if (m) return [0, Number(m[1]), ""];
  const ngc = code.match(/^NGC (\d+)(.*)$/);
  if (ngc) return [1, Number(ngc[1]), ngc[2]];
  const ic = code.match(/^IC (\d+)(.*)$/);
  if (ic) return [2, Number(ic[1]), ic[2]];
  return [3, 0, code];
}

function main() {
  const symToZh = loadConstellationZh();
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const rows = db
    .prepare(
      `SELECT name, long_name, catalog_identifier, type, ra, dec, magnitude,
              major_axis, minor_axis, position_angle
       FROM cat
       WHERE ra IS NOT NULL AND dec IS NOT NULL AND NOT (ra = 0 AND dec = 0)`,
    )
    .all();
  db.close();

  const typesList = [...new Set(KSTARS_TYPE_MAP.values())];
  const typeIndex = new Map(typesList.map((t, i) => [t, i]));

  const conList = [];
  const conIndex = new Map();
  const getConIdx = (zh) => {
    let idx = conIndex.get(zh);
    if (idx === undefined) {
      idx = conList.length;
      conList.push(zh);
      conIndex.set(zh, idx);
    }
    return idx;
  };

  const byCode = new Map();
  for (const row of rows) {
    const code = normalizeCode(row.name);
    const raHours = Math.round((row.ra / 15) * 10000) / 10000;
    const decDeg = Math.round(row.dec * 1000) / 1000;
    const mag =
      typeof row.magnitude === "number" && Number.isFinite(row.magnitude) && row.magnitude < 90
        ? Math.round(row.magnitude * 10) / 10
        : null;
    const typeLabel = KSTARS_TYPE_MAP.get(row.type) || "深空天体";
    const tIdx = typeIndex.get(typeLabel);

    const conInfo = Constellation(raHours, decDeg);
    const conZh = symToZh.get(conInfo.symbol) || conInfo.name;
    const cIdx = getConIdx(conZh);

    const { englishName, aliases } = parseLongName(row.long_name, code);
    if (row.catalog_identifier) {
      const ref = normalizeCatalogRef(row.catalog_identifier);
      if (ref.toUpperCase() !== code.toUpperCase() && !aliases.some((a) => a.toUpperCase() === ref.toUpperCase())) {
        aliases.push(ref);
      }
    }

    const zhName = ZH_NAMES[code];
    const displayName = zhName || englishName || code;
    const aliasStr = aliases.length ? aliases.join("|") : "";
    const majArcmin =
      typeof row.major_axis === "number" && Number.isFinite(row.major_axis) && row.major_axis > 0
        ? Math.round(row.major_axis * 100) / 100
        : null;
    const minArcmin =
      typeof row.minor_axis === "number" && Number.isFinite(row.minor_axis) && row.minor_axis > 0
        ? Math.round(row.minor_axis * 100) / 100
        : null;
    const paDeg =
      typeof row.position_angle === "number" && Number.isFinite(row.position_angle)
        ? Math.round(row.position_angle)
        : null;

    const entry = [
      code,
      displayName,
      tIdx,
      cIdx,
      mag,
      raHours,
      decDeg,
      aliasStr || null,
      majArcmin,
      minArcmin,
      paDeg,
    ];
    while (entry.length > 7 && entry[entry.length - 1] === null) {
      entry.pop();
    }

    const key = code.toUpperCase();
    const prev = byCode.get(key);
    if (
      !prev ||
      (prev[4] === null && mag !== null) ||
      ((prev[8] ?? null) === null && majArcmin !== null)
    ) {
      byCode.set(key, entry);
    }
  }

  const objects = [...byCode.values()].sort((a, b) => {
    const ka = sortKey(a[0]);
    const kb = sortKey(b[0]);
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2].localeCompare(kb[2]);
  });

  const payload = {
    source: "OpenNGC (extracted from KStars OpenNGC.kscat, CC-BY-SA-4.0)",
    types: typesList,
    constellations: conList,
    objects,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(payload));
  const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(
    `Wrote ${objects.length} objects (${conList.length} constellations, ${typesList.length} types) -> ${outPath} (${sizeKb} KB)`,
  );
}

main();
