/**
 * scripts/update-draws.js (ES Module + Fallback/Retry)
 * ดึงผลสลากกินแบ่งรัฐบาลล่าสุด (รางวัลที่ 1 และ เลขท้าย 2 ตัว)
 * แล้วอัปเดตลงไฟล์ datadraws.json อัตโนมัติโดยไม่ทับงวดเก่าที่ถูกต้องแล้ว
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_FILE = path.join(__dirname, "..", "datadraws.json");
const MONTHS_TH_SHORT = ["ม.ค.","ก.พ.","มี.ค.","เม.ย.","พ.ค.","มิ.ย.","ก.ค.","ส.ค.","ก.ย.","ต.ค.","พ.ย.","ธ.ค."];
const WEEKDAYS_TH = ["อาทิตย์","จันทร์","อังคาร","พุธ","พฤหัสบดี","ศุกร์","เสาร์"];

const ENDPOINTS = [
  "https://lotto.api.rayriffy.com/latest",
  "https://lotto.api.rayriffy.com/list/1",
];

const pad2 = (n) => String(Number(n) % 100).padStart(2, "0");
const pad6 = (n) => String(Number(n) % 1000000).padStart(6, "0");

function parseThaiLabel(label) {
  const [d, m, y] = String(label || "").trim().split(/\s+/);
  const day = Number(d);
  const monthIdx = MONTHS_TH_SHORT.indexOf(m);
  const yearBE = Number(y);
  if (!day || monthIdx === -1 || !yearBE) return null;
  return {
    day,
    monthIdx,
    yearBE,
    label: `${pad2(day)} ${MONTHS_TH_SHORT[monthIdx]} ${yearBE}`,
    sortKey: yearBE * 10000 + (monthIdx + 1) * 100 + day,
  };
}

function parseIsoDateToThai(isoStr) {
  const m = String(isoStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const yearAD = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const yearBE = yearAD < 2400 ? yearAD + 543 : yearAD;
  if (!day || monthIdx < 0 || monthIdx > 11) return null;
  return {
    day,
    monthIdx,
    yearBE,
    label: `${pad2(day)} ${MONTHS_TH_SHORT[monthIdx]} ${yearBE}`,
    sortKey: yearBE * 10000 + (monthIdx + 1) * 100 + day,
  };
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

async function fetchJsonWithRetry(url, retries = 2, timeoutMs = 12000) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; KritShineAstrology-DrawSync/1.0)",
          "Accept": "application/json,text/plain,*/*",
        },
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      console.warn(`พยายามดึง ${url} รอบที่ ${attempt} ไม่สำเร็จ: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  throw lastErr;
}

function extractPayload(json) {
  if (json?.response?.prizes) return json.response;
  if (Array.isArray(json?.response) && json.response[0]?.id) {
    return json.response[0];
  }
  return null;
}

async function fetchLatestDraw() {
  let lastErr;
  for (const url of ENDPOINTS) {
    try {
      const json = await fetchJsonWithRetry(url);
      let resp = extractPayload(json);

      // กรณีเป็น /list/1 จะได้ id งวดล่าสุด แล้วต้องดึง /lotto/{id} ต่อ
      if (resp && !resp.prizes && resp.id) {
        const detailJson = await fetchJsonWithRetry(`https://lotto.api.rayriffy.com/lotto/${resp.id}`);
        resp = detailJson?.response;
      }
      if (!resp) throw new Error("Invalid API payload");

      let dateInfo = parseIsoDateToThai(resp.date);
      if (!dateInfo && resp.date) {
        const fullMonths = ["มกราคม","กุมภาพันธ์","มีนาคม","เมษายน","พฤษภาคม","มิถุนายน","กรกฎาคม","สิงหาคม","กันยายน","ตุลาคม","พฤศจิกายน","ธันวาคม"];
        const parts = String(resp.date).trim().split(/\s+/);
        const d = Number(parts[0]);
        const mi = fullMonths.indexOf(parts[1]);
        const y = Number(parts[2]);
        if (d && mi !== -1 && y) {
          dateInfo = {
            day: d,
            monthIdx: mi,
            yearBE: y,
            label: `${pad2(d)} ${MONTHS_TH_SHORT[mi]} ${y}`,
            sortKey: y * 10000 + (mi + 1) * 100 + d,
          };
        }
      }
      if (!dateInfo) throw new Error(`Unrecognized draw date: ${resp.date}`);

      const prizes = Array.isArray(resp.prizes) ? resp.prizes : [];
      const runningNumbers = Array.isArray(resp.runningNumbers) ? resp.runningNumbers : [];

      const firstPrizeObj = prizes.find((p) => p.id === "prizeFirst" || String(p.name).includes("รางวัลที่ 1"));
      const last2Obj = runningNumbers.find((r) => r.id === "runningNumberBackTwo" || String(r.name).includes("เลขท้าย 2 ตัว"));

      const firstRaw = Array.isArray(firstPrizeObj?.number) ? firstPrizeObj.number[0] : firstPrizeObj?.number;
      const last2Raw = Array.isArray(last2Obj?.number) ? last2Obj.number[0] : last2Obj?.number;

      const firstClean = String(firstRaw || "").replace(/\D/g, "");
      const last2Clean = String(last2Raw || "").replace(/\D/g, "");

      if (firstClean.length !== 6 || last2Clean.length !== 2) {
        throw new Error(`Incomplete numbers: first=${firstClean}, last2=${last2Clean}`);
      }

      const firstPrize = pad6(firstClean);
      return {
        ...dateInfo,
        last2: pad2(last2Clean),
        first2: firstPrize.slice(-2),
        firstPrize,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("All endpoints failed");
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
  console.log(`อัปเดต datadraws.json สำเร็จ! รวมทั้งหมด ${sorted.length} รอบ (ล่าสุด: ${newest.label})`);
}

main().catch((err) => {
  console.error("อัปเดตไม่สำเร็จ:", err.message || err);
  process.exit(1);
});
