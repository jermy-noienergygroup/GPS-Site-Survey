// Same file as src/address.js in noi-job-intake (up to compareStreets), so both apps read addresses alike. Copy changes across.
// Reads US street addresses well enough to tell whether two spellings mean the same place.
// "6902 Rt. 9" = "6902 US Highway 9"; Main St and Main Ave stay different. No network calls here.

const WORDS = {
  avenue: "ave", av: "ave", aven: "ave", street: "st", str: "st", road: "rd", drive: "dr", lane: "ln", court: "ct", place: "pl",
  boulevard: "blvd", parkway: "pkwy", pky: "pkwy", turnpike: "tpke", tpk: "tpke", tnpk: "tpke", pike: "pike", terrace: "ter",
  circle: "cir", plaza: "plz", square: "sq", highway: "hwy", expressway: "expy", center: "ctr", centre: "ctr", crescent: "cres", wy: "way",
  trail: "trl", north: "n", south: "s", east: "e", west: "w", no: "n", so: "s", mount: "mt", saint: "st", fort: "ft",
  first: "1st", second: "2nd", third: "3rd", fourth: "4th", fifth: "5th", sixth: "6th", seventh: "7th", eighth: "8th", ninth: "9th", tenth: "10th",
};
const SUFFIXES = new Set(["ave", "st", "rd", "dr", "ln", "ct", "pl", "blvd", "pkwy", "tpke", "pike", "ter", "cir", "plz", "sq", "hwy", "expy", "way", "ctr", "cres", "trl"]);
const DIRS = new Set(["n", "s", "e", "w"]);
const ROAD = new Set(["route", "rt", "rte", "hwy", "sr", "cr"]);
const BEFORE_ROAD = new Set(["us", "nj", "state", "county", "interstate"]);
const UNIT = /[\s,]*(?:\b(?:suite|ste|unit|apt|apartment|bldg|building|floor|fl|store|space)\b\.?\s*#?\s*[\w-]*|#\s*[\w-]+).*$/i;

const words = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, " ").trim()
  .split(" ").filter(Boolean).map((w) => (Object.hasOwn(WORDS, w) ? WORDS[w] : w));

export const zipOf = (s) => (String(s).match(/\b(\d{5})(?:-\d{4})?\s*(?:,?\s*USA?)?\s*$/i) || [])[1] || "";
export const townKey = (s) => words(s).filter((w) => !["township", "twp", "borough", "boro", "city", "town"].includes(w)).join(" ");

// "Suite 221" from "575 Prospect St Suite 221, Lakewood NJ"
export function unitOf(address) {
  const street = String(address).split(",").slice(0, 2).join(",");
  const m = street.match(/(?:\b(?:suite|ste|unit|apt|apartment|bldg|building|floor)\b\.?\s*#?\s*[\w-]+|#\s*[\w-]+)/i);
  return m && m.index > 0 ? m[0].trim() : "";
}

// -> { from, to, list, name, suffix, dirs } or null when there's no street number.
// loose: the line may run on into the town ("784 Springfield Ave Summit NJ"), so stop at the street type.
export function parseStreet(line, loose = false) {
  let s = String(line || "").trim().replace(/^#\s*\d+\s*;?\s+(?=\d)/, "").replace(/^#\s*(?=\d)/, "");
  if (!/^\d/.test(s)) s = s.split(",").map((p) => p.trim()).find((p) => /^\d+[a-z]?\s+\D/i.test(p)) || "";
  const m = s.match(/^(\d{1,6}(?:\s*[,&/]\s*\d{1,6})*)(?:\s*-\s*(\d{1,6}))?(?:[a-z](?![a-z]))?\s*(.*)$/i);
  if (!m) return null;
  const list = m[1].split(/\D+/).filter(Boolean).map(Number);
  const from = list[0], second = m[2] === undefined ? null : Number(m[2]);
  // 283-299 is a range; 3-00 (Fair Lawn style) is one number with a second part.
  const isRange = second !== null && second > from && second - from <= 200;
  let t = words(m[3].replace(/,.*$/, "").replace(UNIT, ""));
  if (t.length > 2 && /^[a-z]$/.test(t[0]) && !DIRS.has(t[0])) t = t.slice(1); // "901 A Mantua Pike"

  const road = t.findIndex((w, i) => ROAD.has(w) && /^\d+[a-z]?$/.test(t[i + 1] || ""));
  if (road >= 0) {
    let start = road;
    while (start > 0 && (BEFORE_ROAD.has(t[start - 1]) || ROAD.has(t[start - 1]))) start--;
    t = [...t.slice(0, start), `rt${t[road + 1]}`, ...t.slice(road + 2)];
  }
  if (loose) {
    const end = t.findIndex((w, i) => i > 0 ? SUFFIXES.has(w) : /^rt\d/.test(w));
    if (end >= 0) t = t.slice(0, DIRS.has(t[end + 1]) ? end + 2 : end + 1);
  }
  const all = t;
  const dirs = [];
  if (t.length > 1 && DIRS.has(t[t.length - 1]) && !(t.length === 2 && SUFFIXES.has(t[0]))) { dirs.push(t[t.length - 1]); t = t.slice(0, -1); }
  if (t.length > 1 && DIRS.has(t[0]) && !(t.length === 2 && SUFFIXES.has(t[1]))) { dirs.push(t[0]); t = t.slice(1); }
  let suffix = "";
  if (t.length > 1 && SUFFIXES.has(t[t.length - 1])) { suffix = t[t.length - 1]; t = t.slice(0, -1); }
  const name = (t.length ? t : all).join("");
  return name ? { from, to: isRange ? second : from, part: isRange ? null : second, second, list, name, suffix, dirs: dirs.join("") } : null;
}

const sameNumber = (a, b) => {
  if ((a.part !== null || b.part !== null) && a.second !== null && b.second !== null && a.second !== b.second) return false; // 3-00 vs 3-10
  return a.list.some((n) => b.list.includes(n)) || (a.from <= b.to && b.from <= a.to);
};

// "same", "similar" (same number and street name, but Ave vs St or North vs South), or null.
export function compareStreets(a, b) {
  if (!a || !b || a.name !== b.name || !sameNumber(a, b)) return null;
  const agree = (x, y) => !x || !y || x === y;
  return agree(a.suffix, b.suffix) && agree(a.dirs, b.dirs) ? "same" : "similar";
}

