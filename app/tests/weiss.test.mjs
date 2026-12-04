import { test } from "node:test";
import assert from "node:assert/strict";
import { kindOf, weissRows, weissSummary, findStation, parseResultsJson, sameRecording, photoMove } from "../src/lib/weiss.js";

const stations = [
  { id: "1", station: "TD010TTM1B02", so: "REUSE", wnaWdt: "WNA-GM3023-8", kind: "", sort: 1 },
  { id: "2", station: "TD049M1B02", so: "SO14154", wnaWdt: "WDT-GM1526-3", kind: "", sort: 2 },
  { id: "3", station: "TD049M2B02", so: "SO14154", wnaWdt: "WDT-GM1526-2", kind: "", sort: 3 },
  { id: "4", station: "TD050TTM1B02", so: "", wnaWdt: "", kind: "", sort: 4 },
];

test("new / reuse comes from the SO# column, TBD when blank, and can be set", () => {
  assert.deepEqual(stations.map(kindOf), ["REUSE", "NEW", "NEW", "TBD"]);
  assert.equal(kindOf({ ...stations[3], kind: "reuse" }), "REUSE");
});

test("the latest recording is the result; earlier ones are kept; a report needs only a result, any number of photos", () => {
  const results = [
    { station: "TD049M1B02", result: "FAIL", recordedAt: "2026-12-01T14:00:00Z", byName: "Tom Jakuszanek", notes: "fault F12" },
    { station: "TD049M1B02", result: "PASS", recordedAt: "2026-12-01T16:00:00Z", byName: "Tom Jakuszanek", notes: "" },
    { station: "TD010TTM1B02", result: "FAIL", recordedAt: "2026-12-01T15:00:00Z", byName: "Tom Jakuszanek", notes: "" },
  ];
  const slots = ["overall", "panel_tag", "weiss_tag", "him_ip"];
  const photos = slots.map(slot => ({ station: "TD049M1B02", slot, path: "p/" + slot }));
  let rows = weissRows(stations, results, photos);
  const r = rows.find(x => x.station === "TD049M1B02");
  assert.equal(r.result, "PASS");
  assert.equal(r.history.length, 1);
  assert.equal(r.history[0].notes, "fault F12");
  assert.equal(r.photoCount, 4);
  assert.deepEqual(r.missing, ["Motor Nameplate"]);
  assert.equal(r.ready, true);                              // four photos are enough
  assert.equal(r.current.result, "PASS");
  assert.equal(weissRows(stations, results, []).find(x => x.station === "TD049M1B02").ready, true);   // and none
  assert.equal(weissRows(stations, results, []).find(x => x.station === "TD049M2B02").ready, false);  // no result, no report
  rows = weissRows(stations, results, [...photos, { station: "TD049M1B02", slot: "nameplate", path: "p/n" }]);
  assert.equal(rows.find(x => x.station === "TD049M1B02").photoCount, 5);
  assert.deepEqual(weissSummary(rows), { total: 4, pass: 1, fail: 1, done: 2, todo: 2, reports: 2 });
  assert.equal(rows.find(x => x.station === "TD010TTM1B02").ready, true);   // a fail's report needs no photos
});

test("a station by a unique leading part of its name", () => {
  const rows = weissRows(stations, [], []);
  assert.equal(findStation(rows, "td010")?.station, "TD010TTM1B02");
  assert.equal(findStation(rows, "TD049M"), null);        // two match
  assert.equal(findStation(rows, "TD049M2")?.station, "TD049M2B02");
});

test("weiss.py's results.json: history first, then the current result; type and photos", () => {
  const got = parseResultsJson({
    TD050TTM1B02: {
      result: "PASS", timestamp: "2026-12-01T14:30:00", by: "Tom Jakuszanek", notes: "", type: "REUSE",
      history: [{ result: "FAIL", timestamp: "2026-12-01T10:00:00", by: "Tom Jakuszanek", notes: "F12" }],
      photos: { overall: { file: "Photos/TD050TTM1B02/1_overall.jpg", taken: "2026-12-01T14:20:00" }, bogus: { file: "x" } },
    },
  });
  assert.deepEqual(got.results.map(r => r.result), ["FAIL", "PASS"]);
  assert.equal(new Date(got.results[1].recordedAt).getHours(), 14);   // local time, as recorded
  assert.deepEqual(got.kinds, { TD050TTM1B02: "REUSE" });
  assert.equal(got.photos.length, 1);
  assert.equal(got.photos[0].file, "Photos/TD050TTM1B02/1_overall.jpg");
  assert.ok(sameRecording(got.results[1], { ...got.results[1], recordedAt: new Date(new Date(got.results[1].recordedAt).getTime() + 30000).toISOString() }));
});

import { exifTaken } from "../src/lib/weissPhoto.js";
// A JPEG header with an EXIF block: IFD0 → Exif IFD → DateTimeOriginal.
function jpegWithExif(stamp, le = true) {
  const tiff = [], u16 = n => le ? [n & 255, n >> 8] : [n >> 8, n & 255];
  const u32 = n => le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24] : [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  tiff.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  tiff.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(26), ...u32(0));          // IFD0 at 8 → Exif IFD at 26
  tiff.push(...u16(1), ...u16(0x9003), ...u16(2), ...u32(20), ...u32(44), ...u32(0));         // Exif IFD at 26 → string at 44
  tiff.push(...[...stamp].map(c => c.charCodeAt(0)), 0);
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xd9]).buffer;
}
test("the time a photo was taken, from its EXIF (either byte order); none when there isn't one", () => {
  for (const le of [true, false]) {
    const t = new Date(exifTaken(jpegWithExif("2026:12:01 14:22:05", le)));
    assert.deepEqual([t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes()], [2026, 12, 1, 14, 22]);
  }
  assert.equal(exifTaken(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer), null);
  assert.equal(exifTaken(new Uint8Array([1, 2, 3, 4]).buffer), null);
});

import { weissReportPdf } from "../src/lib/weissPdf.js";
test("the report's file name is the unit, then the date it was validated as YYMMDD", () => {
  const row = { station: "TD049M2B02", so: "SO14154", wnaWdt: "WDT-GM1526-2", kind: "NEW", at: new Date(2026, 11, 1, 13, 28).toISOString(), by: "Tom Jakuszanek", notes: "" };
  assert.equal(weissReportPdf(row, {}).filename, "TD049M2B02 Validation Report - 261201.pdf");
});

test("a fail's report is one page, red FAIL, with the reason and no photos", async () => {
  const row = { station: "TD070TTM1B02", so: "REUSE", wnaWdt: "WNA-GM2323-3", kind: "REUSE", result: "FAIL", at: new Date(2026, 11, 2, 9, 5).toISOString(), by: "Tom Jakuszanek", notes: "Fault F12 on enable" };
  const { blob, filename } = weissReportPdf(row);
  assert.equal(filename, "TD070TTM1B02 Validation Report - 261202.pdf");
  const text = Buffer.from(await blob.arrayBuffer()).toString("latin1");
  assert.equal((text.match(/\/Type \/Page\b/g) || []).length, 1);
  assert.match(text, /Reason for fail/);
  assert.match(text, /Fault F12 on enable/);
  assert.match(text, /\(FAIL\)/);
});

test("moving photos to another station: a slot it already has can't take one", () => {
  const photos = [
    { station: "TD390M2B02", slot: "overall" }, { station: "TD390M2B02", slot: "nameplate" },
    { station: "TD370M2B02", slot: "nameplate" }, { station: "TD049M1B02", slot: "overall" },
  ];
  const m = photoMove(photos, "TD390M2B02", "TD370M2B02");
  assert.deepEqual(m.moves.map(p => p.slot), ["overall"]);
  assert.deepEqual(m.clashes, ["Motor Nameplate"]);
  assert.deepEqual(photoMove(photos, "TD390M2B02", "TD050TTM1B02").clashes, []);
});
