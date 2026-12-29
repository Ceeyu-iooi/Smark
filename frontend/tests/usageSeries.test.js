import test from "node:test";
import assert from "node:assert/strict";
import { dailyUsageRows } from "../src/charts/usageSeries.js";

test("a Beijing day after midnight includes today while UTC is yesterday", () => {
  const rows = dailyUsageRows(
    [{ date: "2026-12-11", promptTokens: 12, completionTokens: 3 }],
    "tokens",
    7,
    new Date("2026-12-10T17:00:00Z"),
  );
  assert.deepEqual(rows.at(-1), { date: "2026-12-11", total: 15 });
});
test("all history caps at the latest 366 days and retains the newest observation", () => {
  const rows = dailyUsageRows(
    [
      { date: "2024-01-01", promptTokens: 10, completionTokens: 5 },
      { date: "2026-12-11", promptTokens: 20, completionTokens: 4 },
    ],
    "tokens",
    0,
    new Date("2026-12-11T04:00:00Z"),
  );
  assert.equal(rows.length, 366);
  assert.deepEqual(rows.at(-1), { date: "2026-12-11", total: 24 });
  assert.equal(
    rows.some((row) => row.date === "2024-01-01"),
    false,
  );
});
test("days without calls and reported zero both plot at zero", () => {
  const rows = dailyUsageRows(
    [{ date: "2026-12-10", promptTokens: 0, completionTokens: 0 }],
    "tokens",
    2,
    new Date("2026-12-11T04:00:00Z"),
  );
  assert.deepEqual(
    rows.map((row) => row.total),
    [0, 0],
  );
});
test("cache rate has no denominator for zero or unavailable input usage", () => {
  const rows = dailyUsageRows(
    [
      { date: "2026-12-09", promptTokens: 100, cachedTokens: 50 },
      { date: "2026-12-10", promptTokens: 0, cachedTokens: 0 },
      { date: "2026-12-11", promptTokens: 20, cachedTokens: null },
    ],
    "rate",
    3,
    new Date("2026-12-11T04:00:00Z"),
  );
  assert.deepEqual(
    rows.map((row) => row.total),
    [50, null, null],
  );
});

test("60 Beijing calendar days retain partial totals and distinguish zero from unknown", () => {
  const days = dailyUsageRows([
    { date: "2026-12-12", knownTokens: 0 },
    { date: "2026-12-13", knownTokens: 170, completionTokens: null }
  ], "tokens", 60, new Date("2026-12-12T16:01:00Z"));
  assert.equal(days.length, 60);
  assert.deepEqual(days.slice(-3).map(day => day.total), [0, 0, 170]);
});

test("period bounds and incomplete receipts",()=>{
  const end=new Date("2026-12-12T05:00:00Z");
  const data=[{date:"2026-12-11",measuredHits:40,measuredInput:80},{date:"2026-12-12",remoteCalls:1}];
  assert.deepEqual(dailyUsageRows(data,"rate",7,end,"2026-12-10T16:00:00Z").map(r=>r.total),[50,null]);
  assert.equal(dailyUsageRows(data,"tokens",1,end)[0].total,null);
});
