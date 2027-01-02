/**
 * scripts/update-draws.js (ES Module + Multi-Source HTML/API Fallback)
 * ดึงผลสลากกินแบ่งรัฐบาลล่าสุด (รางวัลที่ 1 และ เลขท้าย 2 ตัว)
 * ไล่ลองหลายแหล่งแบบ try/catch แล้วอัปเดตลง datadraws.json โดยไม่ทับงวดเก่า
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_FILE = path.join(__dirname, "..", "datadraws.json");
const MONTHS_TH_SHORT = ["ม.ค.","ก.พ.","มี.ค.","เม.ย.","พ.ค.","มิ.ย.","ก.ค.","ส.ค.","ก.ย.","ต.ค.","พ.ย.","ธ.ค."];
const MONTHS_TH_FULL = ["มกราคม","กุมภาพันธ์","มีนาคม","เมษายน","พฤษภาคม","มิถุนายน","กรกฎาคม","สิงหาคม","กันยายน","ตุลาคม","พฤศจิกายน","ธันวาคม"];
const MONTHS_EN = {
  january: 0, jan: 0,
  february: 1, feb: 1,
  march: 2, mar: 2,
  april: 3, apr: 3,
  may: 4,
  june: 5, jun: 5,
  july: 6, jul: 6,
  august: 7, aug: 7,
  september: 8, sep: 8, sept: 8,
  october: 9, oct: 9,
  november: 10, nov: 10,
  december: 11, dec: 11,
};
const WEEKDAYS_TH = ["อาทิตย์","จันทร์","อังคาร","พุธ","พฤหัสบดี","ศุกร์","เสาร์"];

const pad2 = (n) => String(Number(n) % 100).padStart(2, "0");
const pad6 = (n) => String(Number(n) % 1000000).padStart(6, "0");

function makeDateInfo(day, monthIdx, yearBE) {
  if (!day || monthIdx < 0 || monthIdx > 11 || !yearBE) return null;
  return {
    day,
    monthIdx,
    yearBE,
    label: `${pad2(day)} ${MONTHS_TH_SHORT[monthIdx]} ${yearBE}`,
    sortKey: yearBE * 10000 + (monthIdx + 1) * 100 + day,
  };
}

function parseThaiLabel(label) {
  const [d, m, y] = String(label || "").trim().split(/\s+/);
  const day = Number(d);
  const monthIdx = MONTHS_TH_SHORT.indexOf(m);
  const yearBE = Number(y);
  return makeDateInfo(day, monthIdx, yearBE);
}

function parseIsoDateToThai(isoStr) {
  const m = String(isoStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const yearAD = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const yearBE = yearAD < 2400 ? yearAD + 543 : yearAD;
  return makeDateInfo(day, monthIdx, yearBE);
}

function estimateNextRound(latest) {
  let { day, monthIdx, yearBE } = latest;
  if (day <= 5) {
    day = monthIdx === 0 ? 17 : 16;
  } else {
    monthIdx += 1;
    if (monthIdx > 11) {
      monthIdx = 0;
      yearBE += 1;
    }
    day = monthIdx === 0 ? 2 : (monthIdx === 11 ? 16 : 1);
  }
  const dt = new Date(yearBE - 543, monthIdx, day);
  return {
    nextRound: `${pad2(day)} ${MONTHS_TH_SHORT[monthIdx]} ${yearBE}`,
    nextWeekday: WEEKDAYS_TH[dt.getDay()],
  };
}

function stripHtml(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchTextWithRetry(url, retries = 2, timeoutMs = 12000) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
          "Accept-Language": "th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7",
        },
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      console.warn(`[${url}] รอบ ${attempt} ไม่สำเร็จ: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  throw lastErr;
}

async function sourceRayriffy() {
  const raw = await fetchTextWithRetry("https://lotto.api.rayriffy.com/latest");
  const json = JSON.parse(raw);
  const resp = json?.response;
  if (!resp) throw new Error("Invalid Rayriffy payload");

  let dateInfo = parseIsoDateToThai(resp.date);
  if (!dateInfo && resp.date) {
    const parts = String(resp.date).trim().split(/\s+/);
    dateInfo = makeDateInfo(Number(parts[0]), MONTHS_TH_FULL.indexOf(parts[1]), Number(parts[2]));
  }
  if (!dateInfo) throw new Error(`Unrecognized date: ${resp.date}`);

  const prizes = Array.isArray(resp.prizes) ? resp.prizes : [];
  const running = Array.isArray(resp.runningNumbers) ? resp.runningNumbers : [];
  const firstObj = prizes.find((p) => p.id === "prizeFirst" || String(p.name).includes("รางวัลที่ 1"));
  const last2Obj = running.find((r) => r.id === "runningNumberBackTwo" || String(r.name).includes("เลขท้าย 2 ตัว"));

  const firstClean = String(Array.isArray(firstObj?.number) ? firstObj.number[0] : firstObj?.number || "").replace(/\D/g, "");
  const last2Clean = String(Array.isArray(last2Obj?.number) ? last2Obj.number[0] : last2Obj?.number || "").replace(/\D/g, "");
  if (firstClean.length !== 6 || last2Clean.length !== 2) {
    throw new Error(`Incomplete numbers: ${firstClean} / ${last2Clean}`);
  }

  const firstPrize = pad6(firstClean);
  return { ...dateInfo, last2: pad2(last2Clean), first2: firstPrize.slice(-2), firstPrize, source: "rayriffy" };
}

async function sourceThaigerHtml() {
  const html = await fetchTextWithRetry("https://thethaiger.com/thai-lottery");
  const text = stripHtml(html);

  const dateMatch = text.match(/Government Lottery Results\s+(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i);
  if (!dateMatch) throw new Error("Thaiger date not found");
  const day = Number(dateMatch[1]);
  const monthIdx = MONTHS_EN[dateMatch[2].toLowerCase()];
  const yearBE = Number(dateMatch[3]) < 2400 ? Number(dateMatch[3]) + 543 : Number(dateMatch[3]);
  const dateInfo = makeDateInfo(day, monthIdx, yearBE);
  if (!dateInfo) throw new Error("Thaiger date invalid");

  const firstMatch = text.match(/1st prize\s+(\d{6}|X{6})/i);
  const last2Match = text.match(/last 2 digits\s+(\d{2}|X{2})/i);
  if (!firstMatch || !last2Match || /X/i.test(firstMatch[1]) || /X/i.test(last2Match[1])) {
    throw new Error("Thaiger numbers not published yet");
  }

  const firstPrize = pad6(firstMatch[1]);
  return { ...dateInfo, last2: pad2(last2Match[1]), first2: firstPrize.slice(-2), firstPrize, source: "thaiger" };
}

async function sourceCh7Html() {
  const html = await fetchTextWithRetry("https://www.ch7.com/th/lotto/");
  const text = stripHtml(html);

  const firstMatch = text.match(/รางวัลที่\s*1[^\d]{0,80}(\d{6})/);
  const last2Match = text.match(/เลขท้าย\s*2\s*ตัว[^\d]{0,80}(\d{2})/);
  if (!firstMatch || !last2Match) throw new Error("CH7 numbers not found");

  const dateMatch = text.match(/(\d{1,2})\s+(มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)\s+(\d{4})/);
  const dateInfo = dateMatch
    ? makeDateInfo(Number(dateMatch[1]), MONTHS_TH_FULL.indexOf(dateMatch[2]), Number(dateMatch[3]))
    : null;
  if (!dateInfo) throw new Error("CH7 date not found");

  const firstPrize = pad6(firstMatch[1]);
  return { ...dateInfo, last2: pad2(last2Match[1]), first2: firstPrize.slice(-2), firstPrize, source: "ch7" };
}

async function sourceLotteryCoThHtml() {
  const html = await fetchTextWithRetry("https://www.lottery.co.th/tag/lotto");
  const text = stripHtml(html);

  const dateMatch = text.match(/งวด\s*(\d{1,2})\s+(ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)\s*(\d{2,4})/);
  if (!dateMatch) throw new Error("Lottery.co.th date not found");
  const mShortIdx = MONTHS_TH_SHORT.indexOf(dateMatch[2]);
  const mFullIdx = MONTHS_TH_FULL.indexOf(dateMatch[2]);
  const monthIdx = mShortIdx !== -1 ? mShortIdx : mFullIdx;
  let yearBE = Number(dateMatch[3]);
  if (yearBE < 100) yearBE += 2500;
  const dateInfo = makeDateInfo(Number(dateMatch[1]), monthIdx, yearBE);
  if (!dateInfo) throw new Error("Lottery.co.th date invalid");

  const firstMatch = text.match(/รางวัลที่\s*1[^\d]{0,80}(\d{6})/);
  const last2Match = text.match(/เลขท้าย\s*2\s*ตัว[^\d]{0,80}(\d{2})/);
  if (!firstMatch || !last2Match) throw new Error("Lottery.co.th numbers not found");

  const firstPrize = pad6(firstMatch[1]);
  return { ...dateInfo, last2: pad2(last2Match[1]), first2: firstPrize.slice(-2), firstPrize, source: "lottery.co.th" };
}

async function fetchLatestDraw() {
  const sources = [
    sourceRayriffy,
    sourceThaigerHtml,
    sourceCh7Html,
    sourceLotteryCoThHtml,
  ];

  const errors = [];
  for (const fn of sources) {
    try {
      const res = await fn();
      return res;
    } catch (err) {
      errors.push(`${fn.name}: ${err.message}`);
    }
  }
  throw new Error(`ทุกแหล่งไม่สำเร็จ -> ${errors.join(" | ")}`);
}

async function main() {
  if (!fs.existsSync(DATA_FILE)) {
    throw new Error(`ไม่พบไฟล์ ${DATA_FILE}`);
  }

  const currentData = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  const existingDraws = Array.isArray(currentData.draws) ? currentData.draws : [];

  const map = new Map();
  for (const item of existingDraws) {
    const parsed = parseThaiLabel(item.label);
    if (!parsed) continue;
    map.set(parsed.sortKey, {
      label: parsed.label,
      last2: pad2(item.last2),
      first2: item.first2 ? pad2(item.first2) : pad2(item.last2),
      ...(item.firstPrize ? { firstPrize: pad6(item.firstPrize) } : {}),
      _sortKey: parsed.sortKey,
    });
  }

  const latestFetched = await fetchLatestDraw();
  console.log("ผลล่าสุดที่ดึงได้:", latestFetched);

  const prev = map.get(latestFetched.sortKey);
  if (
    prev &&
    prev.last2 === latestFetched.last2 &&
    prev.first2 === latestFetched.first2 &&
    prev.firstPrize === latestFetched.firstPrize
  ) {
    console.log("ข้อมูลใน datadraws.json เป็นงวดล่าสุดอยู่แล้ว ไม่มีการเปลี่ยนแปลง");
    return;
  }

  map.set(latestFetched.sortKey, {
    label: latestFetched.label,
    last2: latestFetched.last2,
    first2: latestFetched.first2,
    firstPrize: latestFetched.firstPrize,
    _sortKey: latestFetched.sortKey,
  });

  const sorted = [...map.values()]
    .sort((a, b) => a._sortKey - b._sortKey)
    .map(({ _sortKey, ...rest }) => rest);

  const newest = sorted[sorted.length - 1];
  const newestParsed = parseThaiLabel(newest.label);
  const nextInfo = estimateNextRound(newestParsed);
  const todayIso = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

  const nextJson = {
    meta: {
      updatedAt: todayIso,
      totalDraws: sorted.length,
      latestRound: newest.label,
      latestDisplay: `${newest.first2},${newest.last2} (${newest.label})`,
      nextRound: nextInfo.nextRound,
      nextWeekday: nextInfo.nextWeekday,
    },
    draws: sorted,
  };

  fs.writeFileSync(DATA_FILE, JSON.stringify(nextJson, null, 2) + "\n", "utf8");
  console.log(`อัปเดต datadraws.json สำเร็จ (${latestFetched.source}) รวม ${sorted.length} รอบ (ล่าสุด: ${newest.label})`);
}

main().catch((err) => {
  console.error("อัปเดตไม่สำเร็จ:", err.message || err);
  process.exit(1);
});
