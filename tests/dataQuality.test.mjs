import test from "node:test";
import assert from "node:assert/strict";

import {
  sanitizePhone,
  clampVitals,
  normalizeSalt,
} from "../src/lib/dataQuality.ts";

test("sanitizePhone strips formatting, trims country codes, and enforces <6 digit fallback", () => {
  assert.equal(sanitizePhone("+91 98765-43210"), "9876543210");
  assert.equal(sanitizePhone("09876543210"), "9876543210");
  assert.equal(sanitizePhone("9876543210"), "9876543210");
  assert.equal(sanitizePhone("(080) 4123-4567"), "8041234567");
  assert.equal(sanitizePhone("123456"), "123456");

  // < 6 digits or non-string / empty falls back to 9999900000
  assert.equal(sanitizePhone("12345"), "9999900000");
  assert.equal(sanitizePhone(""), "9999900000");
  assert.equal(sanitizePhone("   "), "9999900000");
  assert.equal(sanitizePhone("no phone"), "9999900000");
  assert.equal(sanitizePhone(null), "9999900000");
  assert.equal(sanitizePhone(undefined), "9999900000");
});

test("clampVitals parses finite numbers/strings, clamps to physiological bounds, and drops invalid fields", () => {
  assert.deepEqual(
    clampVitals({
      bp_sys: "999",
      bp_dia: 10,
      pulse: 250,
      spo2: "150",
      temp_f: 112.46,
      weight_kg: 1.2,
    }),
    {
      bp_sys: 260,
      bp_dia: 30,
      pulse: 220,
      spo2: 100,
      temp_f: 108,
      weight_kg: 2,
    }
  );

  assert.deepEqual(
    clampVitals({
      bp_sys: 20,
      bp_dia: "200",
      pulse: "12",
      spo2: 10,
      temp_f: "88.2",
      weight_kg: "320.78",
    }),
    {
      bp_sys: 50,
      bp_dia: 160,
      pulse: 30,
      spo2: 50,
      temp_f: 94,
      weight_kg: 250,
    }
  );

  // Rounds integers for bp/pulse/spo2 and 1 decimal for temp_f/weight_kg
  assert.deepEqual(
    clampVitals({
      bp_sys: "136.6",
      bp_dia: 84.2,
      pulse: 98.7,
      spo2: 97.4,
      temp_f: "101.64",
      weight_kg: "15.56",
    }),
    {
      bp_sys: 137,
      bp_dia: 84,
      pulse: 99,
      spo2: 97,
      temp_f: 101.6,
      weight_kg: 15.6,
    }
  );

  // Never coerces empty strings, whitespace, null, booleans, objects, or non-finite values to 0
  assert.deepEqual(
    clampVitals({
      bp_sys: "",
      bp_dia: "   ",
      pulse: null,
      spo2: undefined,
      temp_f: NaN,
      weight_kg: Infinity,
    }),
    {}
  );

  assert.deepEqual(
    clampVitals({
      bp_sys: true,
      bp_dia: false,
      pulse: {},
      spo2: [95],
      temp_f: -Infinity,
      weight_kg: "74.0",
    }),
    { weight_kg: 74 }
  );

  assert.deepEqual(clampVitals(null), {});
  assert.deepEqual(clampVitals([]), {});
});

test("normalizeSalt splits on +, /, ,, normalizes spacing/casing, and deduplicates preserving order", () => {
  assert.deepEqual(
    normalizeSalt("  Amoxicillin  +  Clavulanic   Acid "),
    ["amoxicillin", "clavulanic acid"]
  );
  assert.deepEqual(
    normalizeSalt("Tramadol / Paracetamol , paracetamol +  TRAMADOL "),
    ["tramadol", "paracetamol"]
  );
  assert.deepEqual(
    normalizeSalt("Aceclofenac + Paracetamol + Serratiopeptidase"),
    ["aceclofenac", "paracetamol", "serratiopeptidase"]
  );
  assert.deepEqual(normalizeSalt(""), []);
  assert.deepEqual(normalizeSalt(" + / , "), []);
  assert.deepEqual(normalizeSalt(undefined), []);
});

test("sanitizePhone and clampVitals normalize localized Unicode digits", () => {
  assert.equal(sanitizePhone("+९१ ९८७६५-४३२१०"), "9876543210");
  assert.equal(sanitizePhone("٠٩٨٧٦٥٤٣٢١٠"), "9876543210");
  assert.deepEqual(
    clampVitals({
      bp_sys: "१३०",
      bp_dia: "८०",
      spo2: "९८",
      weight_kg: "७४.५",
    }),
    {
      bp_sys: 130,
      bp_dia: 80,
      spo2: 98,
      weight_kg: 74.5,
    }
  );
});
