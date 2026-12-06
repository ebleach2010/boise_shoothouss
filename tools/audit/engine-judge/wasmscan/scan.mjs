import fs from 'node:fs';
import wabtInit from 'wabt';
const file = process.argv[2];
const buf = fs.readFileSync(file);
const wabt = await wabtInit();
const feats = { simd: true, relaxed_simd: true, threads: true, bulk_memory: true, sat_float_to_int: true, sign_extension: true, mutable_globals: true, multi_value: true, reference_types: true, exceptions: true, tail_call: true };
const mod = wabt.readWasm(buf, { readDebugNames: false, features: feats });
const wat = mod.toText({ foldExprs: false, inlineExport: false });
const count = (re) => (wat.match(re) || []).length;
const out = {
  file, bytes: buf.length, watChars: wat.length,
  funcs: count(/^\s*\(func /gm),
  v128_ops: count(/\b(v128|i8x16|i16x8|i32x4|i64x2|f32x4|f64x2)\.[a-z_0-9]+/g),
  relaxed_simd_ops: count(/relaxed_/g),
  atomics: count(/\batomic\./g),
  f32_ops: count(/\bf32\.(add|sub|mul|div|sqrt)\b/g),
  f64_ops: count(/\bf64\.(add|sub|mul|div|sqrt)\b/g),
  fp_nearest_minmax: count(/\bf(32|64)\.(min|max|nearest|copysign)\b/g),
  reinterpret: count(/\b(i32\.reinterpret_f32|i64\.reinterpret_f64)\b/g),
  imports_math: (wat.match(/\(import "[^"]*" "[^"]*"/g) || []).slice(0, 80),
};
console.log(JSON.stringify(out, null, 1));
