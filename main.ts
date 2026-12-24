// Proud Cat, Obvious Crime Scene: Wordless Picture Contest
//
// The bounty asks for one wordless, funny illustration, exactly
// 1024 by 1024 pixels and at most 1 MiB as a whole PNG or JPEG,
// of a house cat sitting proudly beside an overturned flowerpot
// or spilled coffee cup, wearing the serene face of a cat that
// has done nothing wrong. The joke must read at a glance with no
// caption, so this picture carries no words or letters anywhere.
//
// Staging, so the scene lands in one look:
//   - The cat sits dead centre, chest out, chin up, front paws
//     placed neatly together like a statue of innocence.
//   - Its eyes are closed in serene contentment and its mouth is
//     one small smug curve: the face of a cat at peace.
//   - To its right the flowerpot lies on its side, soil spilled
//     across the floor, the plant sprawled out of the pot, and
//     one green leaf perched accusingly on the cat's own head.
//   - To its left a coffee cup has rolled onto its side in a
//     spreading brown puddle, still dripping from the rim.
//   - A short trail of small brown paw prints leads from the
//     puddle straight to the cat's clean white paws, and there
//     is soil dusted on one of those paws for good measure.
//   - The tail curls around the front, striped and tidy, as if
//     the whole scene had been arranged for a portrait.
//
// Everything is drawn in code with signed-distance shapes over a
// fixed-seed scatter for the spilled soil, then encoded as a PNG
// with only the Node standard library. Running it twice produces
// exactly the same bytes, which the read-back check verifies.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const MAX_BYTES = 1024 * 1024; // the 1 MiB gate from the kit rules

type RGB = [number, number, number];
const px = new Float32Array(W * H * 3);

function hex(s: string): RGB {
  return [
    parseInt(s.slice(1, 3), 16),
    parseInt(s.slice(3, 5), 16),
    parseInt(s.slice(5, 7), 16),
  ];
}

// Fixed-seed generator so the soil scatter is identical on every
// run and the output bytes never drift between runs.
let seed = 588862;
function rand(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

// Paint one signed-distance shape: coverage is 1 well inside the
// shape, 0 well outside, and smoothly blended across the edge so
// every outline comes out anti-aliased without a graphics library.
function paint(
  x0: number, y0: number, x1: number, y1: number,
  sdf: (x: number, y: number) => number, color: RGB, alpha = 1,
): void {
  const loX = Math.max(0, Math.floor(x0));
  const hiX = Math.min(W - 1, Math.ceil(x1));
  const loY = Math.max(0, Math.floor(y0));
  const hiY = Math.min(H - 1, Math.ceil(y1));
  for (let y = loY; y <= hiY; y++) {
    for (let x = loX; x <= hiX; x++) {
      const d = sdf(x + 0.5, y + 0.5);
      const cover = Math.min(1, Math.max(0, 0.5 - d)) * alpha;
      if (cover <= 0) continue;
      const i = (y * W + x) * 3;
      px[i] += (color[0] - px[i]) * cover;
      px[i + 1] += (color[1] - px[i + 1]) * cover;
      px[i + 2] += (color[2] - px[i + 2]) * cover;
    }
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, rot = 0, a = 1): void {
  const m = Math.max(rx, ry) + 2;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  paint(cx - m, cy - m, cx + m, cy + m, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cos + dy * sin) / rx;
    const v = (-dx * sin + dy * cos) / ry;
    return (Math.sqrt(u * u + v * v) - 1) * Math.min(rx, ry);
  }, c, a);
}

function circle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  ellipse(cx, cy, r, r, c, 0, a);
}

function rrect(cx: number, cy: number, hw: number, hh: number, r: number, c: RGB, rot = 0): void {
  const m = Math.hypot(hw, hh) + 2;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  paint(cx - m, cy - m, cx + m, cy + m, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = Math.abs(dx * cos + dy * sin) - (hw - r);
    const v = Math.abs(-dx * sin + dy * cos) - (hh - r);
    const ax = Math.max(u, 0), ay = Math.max(v, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(u, v), 0) - r;
  }, c);
}

// A thick line segment with round caps: whiskers, stripes, plant
// stems, the tail, and the arcs of the cat's closed eyes.
function seg(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB, a = 1): void {
  const pad = w + 2;
  paint(Math.min(x1, x2) - pad, Math.min(y1, y2) - pad,
    Math.max(x1, x2) + pad, Math.max(y1, y2) + pad, (x, y) => {
      const vx = x2 - x1, vy = y2 - y1;
      const t = Math.min(1, Math.max(0,
        ((x - x1) * vx + (y - y1) * vy) / (vx * vx + vy * vy)));
      return Math.hypot(x - (x1 + vx * t), y - (y1 + vy * t)) - w;
    }, c, a);
}

// A short curved stroke through three points, drawn as two
// segments: the smug mouth and the serene closed eyelids.
function arc(x1: number, y1: number, mx: number, my: number, x2: number, y2: number, w: number, c: RGB): void {
  seg(x1, y1, mx, my, w, c);
  seg(mx, my, x2, y2, w, c);
}

// A smooth quadratic curve sampled into short segments, so closed
// eyelids read as gentle arcs rather than angry chevrons.
function curve(x1: number, y1: number, mx: number, my: number, x2: number, y2: number, w: number, c: RGB): void {
  let prevX = x1, prevY = y1;
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    const x = (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * mx + t * t * x2;
    const y = (1 - t) * (1 - t) * y1 + 2 * (1 - t) * t * my + t * t * y2;
    seg(prevX, prevY, x, y, w, c);
    prevX = x; prevY = y;
  }
}

function tri(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, c: RGB): void {
  const edge = (ax: number, ay: number, bx: number, by: number, x: number, y: number) =>
    ((x - ax) * (by - ay) - (y - ay) * (bx - ax)) /
    Math.hypot(bx - ax, by - ay);
  paint(Math.min(x1, x2, x3) - 2, Math.min(y1, y2, y3) - 2,
    Math.max(x1, x2, x3) + 2, Math.max(y1, y2, y3) + 2, (x, y) => {
      const d1 = edge(x1, y1, x2, y2, x, y);
      const d2 = edge(x2, y2, x3, y3, x, y);
      const d3 = edge(x3, y3, x1, y1, x, y);
      const inside = (d1 >= 0 && d2 >= 0 && d3 >= 0) ||
        (d1 <= 0 && d2 <= 0 && d3 <= 0);
      const m = Math.min(Math.abs(d1), Math.abs(d2), Math.abs(d3));
      return inside ? -m : m;
    }, c);
}

function quad(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number, c: RGB): void {
  tri(x1, y1, x2, y2, x3, y3, c);
  tri(x1, y1, x3, y3, x4, y4, c);
}

// Palette: a calm sage room so the orange cat and the brown mess
// carry the whole joke, with terracotta and coffee as evidence.
const wall = hex("#cfdcc0"), wallLow = hex("#b9cba6");
const floor = hex("#c99a67"), floorDark = hex("#ad7f4f");
const fur = hex("#e8933c"), furDark = hex("#c96f24");
const furLight = hex("#f5b25e"), cream = hex("#fff3e0");
const ink = hex("#38271c"), pink = hex("#ef9db4");
const terra = hex("#b85c38"), terraDark = hex("#96482a");
const soil = hex("#4a3220"), coffee = hex("#5a3a22");
const leaf = hex("#4e8f4a"), leafDark = hex("#3a7038");
const white = hex("#fffdf6"), teal = hex("#3d7f86");

function room(): void {
  for (let y = 0; y < H; y++) {
    const t = y / H;
    const c: RGB = y < 720
      ? [wall[0] + (wallLow[0] - wall[0]) * t,
         wall[1] + (wallLow[1] - wall[1]) * t,
         wall[2] + (wallLow[2] - wall[2]) * t]
      : floor;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2];
    }
  }
  for (let i = 0; i < 8; i++) seg(0, 752 + i * 38, W, 752 + i * 38, 2, floorDark, 0.5);
  seg(0, 720, W, 720, 7, hex("#9db48a")); // skirting board
  // A round rug the cat has chosen as its stage.
  ellipse(512, 884, 452, 104, hex("#7d9db0"));
  ellipse(512, 884, 402, 88, hex("#93b3c4"));
  ellipse(512, 884, 330, 70, hex("#7d9db0"));
  // One calm picture frame and a window, both innocent.
  rrect(176, 240, 104, 132, 10, hex("#8a6844"));
  rrect(176, 240, 86, 114, 6, hex("#e8efdc"));
  circle(150, 196, 30, hex("#f2c94c"));
  tri(96, 330, 176, 240, 256, 330, leaf);
  rrect(852, 232, 116, 150, 10, hex("#8a6844"));
  rrect(852, 232, 98, 132, 6, hex("#cfe4ee"));
  seg(852, 100, 852, 364, 7, hex("#8a6844"));
  seg(754, 232, 950, 232, 7, hex("#8a6844"));
  circle(800, 168, 26, white, 0.9);
  ellipse(830, 168, 34, 20, white, 0, 0.9);
}

function flowerpot(): void {
  // Soil spilled first, so the pot and plant sit in the mess.
  ellipse(796, 884, 196, 44, soil);
  ellipse(716, 902, 120, 30, hex("#5b4028"));
  ellipse(892, 866, 110, 30, hex("#3e2a1a"));
  for (let i = 0; i < 90; i++) {
    const x = 620 + rand() * 370;
    const y = 838 + rand() * 92;
    circle(x, y, 3 + rand() * 7, rand() > 0.5 ? soil : hex("#65482c"), 0.95);
  }
  // The plant sprawled out of the pot, stems bent, leaves flat.
  seg(812, 806, 902, 742, 9, leafDark);
  seg(812, 806, 936, 800, 9, leafDark);
  seg(812, 806, 884, 686, 8, leafDark);
  seg(812, 806, 966, 862, 8, leafDark);
  const leaves: Array<[number, number, number]> = [
    [918, 728, -0.7], [954, 796, 0.15], [896, 668, -1.1],
    [978, 872, 0.5], [864, 700, -0.5], [930, 852, 0.35],
  ];
  for (const [x, y, r] of leaves) {
    ellipse(x, y, 52, 22, leaf, r);
    ellipse(x, y, 34, 12, hex("#69ab5f"), r);
  }
  circle(902, 742, 17, pink); // one flower, face down in spirit
  circle(902, 742, 8, hex("#f2c94c"));
  // The pot itself on its side, rim toward the cat, base away,
  // big enough to read clearly beside the cat's haunch.
  quad(716, 730, 716, 880, 892, 846, 892, 764, terra);
  quad(716, 730, 716, 880, 758, 870, 758, 740, terraDark);
  rrect(708, 805, 28, 88, 12, terraDark);
  ellipse(708, 805, 21, 72, soil); // dark mouth of the pot
  seg(790, 758, 876, 778, 6, terraDark, 0.8); // crack lines
  seg(824, 780, 848, 824, 5, terraDark, 0.8);
  // A broken shard that travelled toward the cat.
  tri(618, 892, 676, 876, 652, 916, terra);
  tri(618, 892, 652, 916, 610, 914, terraDark);
}

function coffeeCup(): void {
  // Puddle first, spreading from the fallen cup toward the cat.
  ellipse(232, 896, 190, 42, coffee);
  ellipse(320, 912, 118, 28, hex("#6b4527"));
  ellipse(150, 880, 96, 26, hex("#4c3018"));
  ellipse(392, 896, 44, 14, coffee);
  // The cup on its side, rim toward the puddle, handle up.
  quad(150, 788, 262, 820, 248, 892, 138, 864, teal);
  ellipse(146, 826, 22, 42, hex("#2f646b"), 0.35); // cup mouth
  ellipse(146, 826, 14, 30, coffee, 0.35);
  curve(186, 792, 240, 724, 268, 800, 13, teal); // handle
  seg(178, 806, 252, 832, 8, white, 0.75); // stripe on the cup
  // One last drip falling from the rim into the puddle.
  ellipse(122, 884, 8, 13, coffee);
  // Paw prints in coffee, leading from the puddle to the cat.
  const prints: Array<[number, number, number]> = [
    [404, 918, 0.4], [452, 946, -0.3], [500, 920, 0.35], [540, 950, -0.2],
  ];
  for (const [x, y, r] of prints) {
    ellipse(x, y, 17, 13, coffee, r, 0.9);
    for (let i = -1; i <= 1; i++) {
      circle(x + i * 15, y - 18, 6.5, coffee, 0.9);
    }
  }
}

function cat(): void {
  // Tail curled around the front, drawn before the body so the
  // tip can come back over the paws at the end.
  const tailPts: Array<[number, number]> = [
    [636, 760], [690, 838], [652, 918], [548, 950], [440, 946], [368, 916],
  ];
  for (let i = 0; i < tailPts.length - 1; i++) {
    seg(tailPts[i][0], tailPts[i][1], tailPts[i + 1][0], tailPts[i + 1][1], 34, fur);
  }
  for (const [x, y] of [[672, 884], [600, 934], [492, 950]] as const) {
    seg(x, y - 26, x + 8, y + 26, 11, furDark);
  }
  // Sitting body: wide haunches, upright chest, statue posture.
  ellipse(512, 742, 196, 208, fur);
  ellipse(392, 836, 96, 104, fur); // haunches
  ellipse(632, 836, 96, 104, fur);
  ellipse(512, 716, 128, 178, furLight);
  ellipse(512, 742, 88, 142, cream); // cream chest bib
  // Back stripes peeking at the sides of the chest.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      seg(512 + s * 150, 640 + i * 74, 512 + s * 186, 664 + i * 74, 12, furDark, 0.85);
    }
  }
  // Front legs straight down, paws together, very proper.
  rrect(466, 830, 34, 108, 30, fur);
  rrect(558, 830, 34, 108, 30, fur);
  seg(466, 796, 466, 918, 4, furDark, 0.6);
  seg(558, 796, 558, 918, 4, furDark, 0.6);
  ellipse(466, 938, 44, 24, cream); // white paws
  ellipse(558, 938, 44, 24, cream);
  seg(452, 926, 452, 948, 4, furDark, 0.7); // toe lines
  seg(480, 926, 480, 948, 4, furDark, 0.7);
  seg(544, 926, 544, 948, 4, furDark, 0.7);
  seg(572, 926, 572, 948, 4, furDark, 0.7);
  // Soil dusted on the right paw: the evidence it forgot.
  for (let i = 0; i < 16; i++) {
    circle(532 + rand() * 56, 922 + rand() * 30, 3 + rand() * 5, soil, 0.9);
  }
  // Head held high, chin up, ears tall and untroubled.
  tri(398, 430, 428, 286, 500, 392, fur); // ears
  tri(626, 430, 596, 286, 524, 392, fur);
  tri(420, 408, 438, 322, 482, 390, pink);
  tri(604, 408, 586, 322, 542, 390, pink);
  circle(512, 486, 142, fur);
  ellipse(512, 530, 104, 88, furLight);
  ellipse(512, 562, 66, 48, cream); // muzzle
  // Forehead stripes, neat as a signature.
  for (const dx of [-44, 0, 44]) {
    seg(512 + dx, 362, 512 + dx, 408, 11, furDark, 0.9);
  }
  seg(388, 470, 430, 482, 10, furDark, 0.8); // cheek stripes
  seg(636, 470, 594, 482, 10, furDark, 0.8);
  // Serene closed eyes: two calm curves, brows relaxed above them.
  curve(414, 484, 448, 510, 482, 484, 8, ink);
  curve(542, 484, 576, 510, 610, 484, 8, ink);
  // Small pink nose and one smug little mouth curve.
  tri(494, 540, 530, 540, 512, 560, pink);
  arc(512, 560, 512, 578, 486, 584, 6, ink);
  arc(512, 560, 512, 578, 538, 584, 6, ink);
  ellipse(420, 548, 22, 13, pink, 0, 0.5); // cheeks
  ellipse(604, 548, 22, 13, pink, 0, 0.5);
  // Whiskers fanned wide, utterly unbothered.
  for (const s of [-1, 1]) {
    seg(512 + s * 62, 544, 512 + s * 196, 516, 4, white, 0.95);
    seg(512 + s * 66, 560, 512 + s * 202, 562, 4, white, 0.95);
    seg(512 + s * 62, 576, 512 + s * 188, 606, 4, white, 0.95);
  }
  // The accusing leaf, perched on its head, unnoticed.
  ellipse(566, 338, 46, 19, leaf, -0.55);
  seg(532, 356, 600, 320, 5, leafDark);
}

function scene(): void {
  room();
  flowerpot();
  coffeeCup();
  cat();
}

// --- Minimal PNG encoder, standard library only -----------------
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    const row = y * (1 + W * 3);
    raw[row] = 0; // filter: none, every row, deterministic
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      const o = row + 1 + x * 3;
      raw[o] = Math.round(Math.min(255, Math.max(0, px[i])));
      raw[o + 1] = Math.round(Math.min(255, Math.max(0, px[i + 1])));
      raw[o + 2] = Math.round(Math.min(255, Math.max(0, px[i + 2])));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function checkGate(png: Buffer): void {
  // Gate check before writing: whole PNG, 1024 by 1024, <= 1 MiB.
  if (png.length > MAX_BYTES) {
    throw new Error(`entry.png is ${png.length} bytes, over the 1 MiB gate`);
  }
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (png[i] !== sig[i]) throw new Error("entry.png lacks a PNG signature");
  }
  if (png.readUInt32BE(16) !== W || png.readUInt32BE(20) !== H) {
    throw new Error("entry.png is not 1024 by 1024 pixels");
  }
}

function outputDir(): string {
  const fromEnv = process.env.MAKEFUN_OUTPUT_DIR;
  return fromEnv && fromEnv.length > 0 ? fromEnv : "/output";
}

function main(): void {
  scene();
  const png = encodePng();
  checkGate(png);
  const dir = outputDir();
  mkdirSync(dir, { recursive: true });
  const target = join(dir, "entry.png");
  writeFileSync(target, png);
  const written = readFileSync(target);
  if (!written.equals(png)) {
    throw new Error("entry.png read-back does not match the rendered image");
  }
  checkGate(written);
  console.log(`wrote ${target} (${written.length} bytes, ${W}x${H})`);
}

main();
