import { test } from "node:test";
import assert from "node:assert/strict";
import { ten99Limit, vendor1099 } from "../src/calc/gl.js";
import { parseUSAddress, tinOf, ten99Export, toCSV, TEN99_COLUMNS } from "../src/lib/ten99Csv.js";
import { pay, books } from "./helpers.mjs";

test("1099 limit: $600 through 2025, $2,000 from 2026", () => {
  assert.equal(ten99Limit(2024), 600);
  assert.equal(ten99Limit("2025"), 600);
  assert.equal(ten99Limit(2026), 2000);
  assert.equal(ten99Limit(2027), 2000); // until the indexed figure is added
});

const vendors = [
  { id: "v1", type: "vendor", name: "Sparky Electric", code: "SPARKY", ten99: "nec", taxId: "12-3456789", address: "100 Main St\nSuite 2\nTroy, MI 48083" },
  { id: "v2", type: "vendor", name: "Pat Welder", code: "PATW", ten99: "nec", taxId: "123456789", address: "5 Elm Rd, Warren MI 48089-1234" },
  { id: "v3", type: "vendor", name: "Small Job Co", ten99: "nec", taxId: "98-7654321", address: "1 A St\nFlint, MI 48502" },
  { id: "v4", type: "vendor", name: "Shop Landlord", ten99: "misc", taxId: "111-22-3333", address: "9 Oak Ave\nSterling Heights MI 48310" },
];
const bill = (id, v, amt, date) => ({ id, vendorId: v, date, amount: amt, lines: [], payments: [pay("p" + id, amt, date)] });

test("1099 vendor report: 2026 payments are tested against $2,000, 2025 against $600", () => {
  const db = books({ contacts: vendors, bills: [bill("a", "v3", 1500, "2026-05-01"), bill("b", "v3", 1500, "2025-05-01")] });
  assert.equal(vendor1099(db, 2026).rows[0].limitMet, false);
  assert.equal(vendor1099(db, 2025).rows[0].limitMet, true);
  assert.equal(vendor1099(db, 2026).limit, 2000);
});

test("parseUSAddress: multi-line, one-line, ZIP+4, and what it can't read", () => {
  assert.deepEqual(parseUSAddress("100 Main St\nSuite 2\nTroy, MI 48083"),
    { line1: "100 Main St", line2: "Suite 2", city: "Troy", state: "MI", zip: "48083", ok: true });
  const one = parseUSAddress("5 Elm Rd, Warren MI 48089-1234");
  assert.equal(one.city, "Warren"); assert.equal(one.zip, "48089-1234"); assert.ok(one.ok);
  const commas = parseUSAddress("5 Elm Rd, Warren, mi 48089");
  assert.equal(commas.state, "MI"); assert.equal(commas.line1, "5 Elm Rd"); assert.ok(commas.ok);
  assert.equal(parseUSAddress("9 Oak Ave\nSterling Heights MI 48310").city, "Sterling Heights");
  assert.equal(parseUSAddress("PO Box 7").ok, false);
  assert.equal(parseUSAddress("").ok, false);
});

test("tinOf: dashes tell EIN from SSN; bare digits are flagged", () => {
  assert.deepEqual(tinOf("12-3456789"), { type: "EIN", digits: "123456789", ok: true });
  assert.deepEqual(tinOf("123-45-6789"), { type: "SSN", digits: "123456789", ok: true });
  assert.equal(tinOf("123456789").ok, false);
  assert.equal(tinOf("").ok, false);
});

test("e-file export: only vendors at or over the limit, one file per form, problems named", () => {
  const db = books({ contacts: vendors, bills: [
    bill("a", "v1", 2500, "2026-03-01"), bill("b", "v2", 3000.5, "2026-04-01"),
    bill("c", "v3", 1999.99, "2026-05-01"), bill("d", "v4", 12000, "2026-06-01")] });
  const x = ten99Export(vendor1099(db, 2026));
  assert.deepEqual(x.nec.map(r => r[3]).sort(), ["Pat Welder", "Sparky Electric"]);
  assert.equal(x.nec.length, 2);
  assert.equal(x.misc.length, 1);
  const sparky = x.nec.find(r => r[3] === "Sparky Electric");
  assert.deepEqual(sparky, ["2026", "EIN", "123456789", "Sparky Electric", "100 Main St", "Suite 2", "Troy", "MI", "48083", "US", "", "SPARKY", "2500.00"]);
  assert.equal(sparky.length, TEN99_COLUMNS.nec.length);
  assert.deepEqual(x.problems.map(p => p.name), ["Pat Welder"]);
  assert.match(x.problems[0].issues[0], /EIN/);
});

test("toCSV quotes commas and quotes", () => {
  assert.equal(toCSV(["a", "b"], [["x, y", 'say "hi"']]), 'a,b\r\n"x, y","say ""hi"""\r\n');
});
