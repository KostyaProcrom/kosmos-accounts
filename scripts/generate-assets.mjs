import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = path.join(rootDir, 'public', 'assets', 'img');
fs.mkdirSync(outDir, { recursive: true });

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(
      raw,
      y * (width * 4 + 1) + 1,
    );
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function canvas(width, height) {
  return new Uint8Array(width * height * 4);
}

function pixel(img, width, x, y, color) {
  if (x < 0 || y < 0 || x >= width) return;
  const index = (y * width + x) * 4;
  if (index < 0 || index + 3 >= img.length) return;
  img[index] = color[0];
  img[index + 1] = color[1];
  img[index + 2] = color[2];
  img[index + 3] = color[3] ?? 255;
}

function rect(img, width, x, y, w, h, color) {
  for (let yy = y; yy < y + h; yy += 1) {
    for (let xx = x; xx < x + w; xx += 1) {
      pixel(img, width, xx, yy, color);
    }
  }
}

function gradient(img, width, x, y, w, h, from, to, alpha = 255) {
  for (let yy = 0; yy < h; yy += 1) {
    const t = h <= 1 ? 0 : yy / (h - 1);
    const color = [
      Math.round(from[0] + (to[0] - from[0]) * t),
      Math.round(from[1] + (to[1] - from[1]) * t),
      Math.round(from[2] + (to[2] - from[2]) * t),
      alpha,
    ];
    rect(img, width, x, y + yy, w, 1, color);
  }
}

function border(img, width, x, y, w, h, color) {
  rect(img, width, x, y, w, 1, color);
  rect(img, width, x, y + h - 1, w, 1, color);
  rect(img, width, x, y, 1, h, color);
  rect(img, width, x + w - 1, y, 1, h, color);
}

const SUIT_DARK = [19, 16, 41, 255];
const SUIT_MID = [34, 28, 70, 255];
const SUIT_LIGHT = [52, 43, 104, 255];
const VIOLET = [139, 92, 246, 255];
const VIOLET_LIGHT = [167, 139, 250, 255];
const CYAN = [34, 211, 238, 255];
const CYAN_SOFT = [103, 232, 249, 255];
const PINK = [244, 114, 182, 255];
const VOID = [8, 7, 18, 255];
const BOOT = [12, 10, 24, 255];

function baseSkin() {
  const img = canvas(64, 64);

  // Head: все шесть граней
  rect(img, 64, 8, 0, 8, 8, SUIT_MID);
  rect(img, 64, 16, 0, 8, 8, SUIT_DARK);
  rect(img, 64, 0, 8, 8, 8, SUIT_MID);
  rect(img, 64, 8, 8, 8, 8, SUIT_MID);
  rect(img, 64, 16, 8, 8, 8, SUIT_MID);
  rect(img, 64, 24, 8, 8, 8, SUIT_DARK);

  // Блик на макушке
  rect(img, 64, 10, 2, 4, 1, SUIT_LIGHT);
  rect(img, 64, 9, 1, 1, 1, VIOLET_LIGHT);
  rect(img, 64, 14, 1, 1, 1, CYAN);

  // Шлем: визор
  rect(img, 64, 8, 8, 8, 8, SUIT_DARK);
  rect(img, 64, 9, 9, 6, 6, VOID);
  gradient(img, 64, 9, 9, 6, 6, [10, 22, 40, 255], [4, 4, 12, 255]);
  border(img, 64, 9, 9, 6, 6, [71, 47, 140, 255]);
  rect(img, 64, 10, 10, 1, 1, CYAN_SOFT);
  rect(img, 64, 11, 11, 1, 1, CYAN);
  rect(img, 64, 10, 11, 1, 1, [103, 232, 249, 170]);
  rect(img, 64, 13, 10, 1, 1, [255, 255, 255, 220]);

  // Боковые панели шлема и затылок
  rect(img, 64, 0, 8, 8, 8, SUIT_DARK);
  rect(img, 64, 0, 10, 1, 4, VIOLET);
  rect(img, 64, 4, 12, 2, 1, PINK);
  rect(img, 64, 16, 8, 8, 8, SUIT_DARK);
  rect(img, 64, 16, 10, 1, 3, CYAN);
  rect(img, 64, 19, 13, 2, 1, SUIT_MID);
  rect(img, 64, 24, 8, 8, 8, SUIT_DARK);
  rect(img, 64, 25, 9, 1, 1, VIOLET_LIGHT);
  rect(img, 64, 29, 12, 2, 1, CYAN);

  // Корпус
  const bodyFaces = [
    [20, 16, 8, 4],
    [28, 16, 8, 4],
    [16, 20, 4, 12],
    [20, 20, 8, 12],
    [28, 20, 4, 12],
    [32, 20, 8, 12],
  ];
  for (const [x, y, w, h] of bodyFaces) rect(img, 64, x, y, w, h, SUIT_DARK);

  // Грудная панель
  rect(img, 64, 22, 22, 4, 5, SUIT_MID);
  border(img, 64, 22, 22, 4, 5, VIOLET);
  rect(img, 64, 23, 23, 2, 2, CYAN);
  rect(img, 64, 23, 23, 1, 1, [255, 255, 255, 255]);
  rect(img, 64, 24, 26, 1, 1, CYAN_SOFT);
  rect(img, 64, 21, 29, 6, 2, VOID);
  rect(img, 64, 23, 29, 2, 1, VIOLET_LIGHT);
  rect(img, 64, 20, 20, 8, 1, SUIT_LIGHT);
  rect(img, 64, 16, 22, 1, 6, VIOLET);
  rect(img, 64, 31, 22, 1, 6, VIOLET);
  rect(img, 64, 20, 31, 8, 1, SUIT_LIGHT);

  // Спина: ранец
  rect(img, 64, 33, 21, 6, 6, SUIT_MID);
  border(img, 64, 33, 21, 6, 6, [70, 55, 140, 255]);
  rect(img, 64, 34, 23, 4, 1, CYAN);
  rect(img, 64, 34, 25, 3, 1, VIOLET);
  rect(img, 64, 33, 27, 6, 1, VOID);

  // Руки: базовые грани
  const rightArmFaces = [
    [44, 16, 4, 4],
    [48, 16, 4, 4],
    [40, 20, 4, 12],
    [44, 20, 4, 12],
    [48, 20, 4, 12],
    [52, 20, 4, 12],
  ];
  const leftArmFaces = [
    [36, 48, 4, 4],
    [40, 48, 4, 4],
    [32, 52, 4, 12],
    [36, 52, 4, 12],
    [40, 52, 4, 12],
    [44, 52, 4, 12],
  ];
  for (const [x, y, w, h] of [...rightArmFaces, ...leftArmFaces]) {
    rect(img, 64, x, y, w, h, SUIT_MID);
  }

  // Наручи и манжеты
  for (const [x, y] of [
    [44, 27],
    [48, 27],
    [40, 27],
    [52, 27],
    [36, 59],
    [40, 59],
    [32, 59],
    [44, 59],
  ]) {
    rect(img, 64, x, y, 4, 1, VOID);
    rect(img, 64, x, y + 1, 4, 1, CYAN);
  }
  rect(img, 64, 44, 21, 4, 2, VIOLET);
  rect(img, 64, 36, 53, 4, 2, VIOLET);
  rect(img, 64, 44, 23, 1, 1, VIOLET_LIGHT);
  rect(img, 64, 36, 55, 1, 1, VIOLET_LIGHT);

  // Ноги
  const rightLegFaces = [
    [4, 16, 4, 4],
    [8, 16, 4, 4],
    [0, 20, 4, 12],
    [4, 20, 4, 12],
    [8, 20, 4, 12],
    [12, 20, 4, 12],
  ];
  const leftLegFaces = [
    [20, 48, 4, 4],
    [24, 48, 4, 4],
    [16, 52, 4, 12],
    [20, 52, 4, 12],
    [24, 52, 4, 12],
    [28, 52, 4, 12],
  ];
  for (const [x, y, w, h] of [...rightLegFaces, ...leftLegFaces]) {
    rect(img, 64, x, y, w, h, SUIT_DARK);
  }

  // Колени и ботинки
  for (const [x, y] of [
    [4, 27],
    [8, 27],
    [0, 27],
    [12, 27],
    [20, 59],
    [24, 59],
    [16, 59],
    [28, 59],
  ]) {
    rect(img, 64, x, y, 4, 1, VIOLET);
  }
  for (const [x, y] of [
    [4, 29],
    [8, 29],
    [0, 29],
    [12, 29],
    [20, 61],
    [24, 61],
    [16, 61],
    [28, 61],
  ]) {
    rect(img, 64, x, y, 4, 3, BOOT);
    rect(img, 64, x, y + 2, 4, 1, CYAN);
  }

  // Верхние и нижние грани ног
  rect(img, 64, 4, 16, 4, 4, SUIT_MID);
  rect(img, 64, 8, 16, 4, 4, BOOT);
  rect(img, 64, 20, 48, 4, 4, SUIT_MID);
  rect(img, 64, 24, 48, 4, 4, BOOT);

  // --- Верхний слой (оверлей) ---
  // Ободок шлема
  border(img, 64, 40, 8, 8, 8, [120, 92, 255, 220]);
  rect(img, 64, 41, 8, 6, 1, [167, 139, 250, 160]);
  rect(img, 64, 40, 0, 8, 1, [139, 92, 246, 180]);
  rect(img, 64, 42, 1, 4, 1, [34, 211, 238, 200]);
  // Антенна
  rect(img, 64, 43, 4, 1, 4, [167, 139, 250, 220]);
  rect(img, 64, 42, 5, 1, 1, [255, 255, 255, 255]);

  // Плечи и светящиеся швы куртки
  rect(img, 64, 20, 36, 8, 1, [139, 92, 246, 170]);
  rect(img, 64, 20, 37, 2, 1, [167, 139, 250, 90]);
  rect(img, 64, 26, 37, 2, 1, [167, 139, 250, 90]);
  rect(img, 64, 20, 47, 8, 1, [34, 211, 238, 120]);
  rect(img, 64, 22, 40, 1, 5, [34, 211, 238, 70]);
  rect(img, 64, 25, 40, 1, 5, [34, 211, 238, 70]);
  rect(img, 64, 16, 33, 4, 1, [139, 92, 246, 160]);
  rect(img, 64, 28, 33, 4, 1, [139, 92, 246, 160]);

  // Наплечники рук
  rect(img, 64, 40, 32, 4, 1, [139, 92, 246, 220]);
  rect(img, 64, 44, 32, 4, 1, [167, 139, 250, 200]);
  rect(img, 64, 48, 32, 4, 1, [139, 92, 246, 220]);
  rect(img, 64, 52, 32, 4, 1, [139, 92, 246, 220]);
  rect(img, 64, 48, 48, 4, 1, [139, 92, 246, 220]);
  rect(img, 64, 52, 48, 4, 1, [167, 139, 250, 200]);
  rect(img, 64, 56, 48, 4, 1, [139, 92, 246, 220]);
  rect(img, 64, 60, 48, 4, 1, [139, 92, 246, 220]);

  // Светящиеся манжеты
  rect(img, 64, 44, 38, 4, 1, [34, 211, 238, 200]);
  rect(img, 64, 40, 38, 4, 1, [34, 211, 238, 120]);
  rect(img, 64, 48, 38, 4, 1, [34, 211, 238, 160]);
  rect(img, 64, 52, 38, 4, 1, [34, 211, 238, 160]);
  rect(img, 64, 52, 54, 4, 1, [34, 211, 238, 200]);
  rect(img, 64, 48, 54, 4, 1, [34, 211, 238, 120]);
  rect(img, 64, 56, 54, 4, 1, [34, 211, 238, 160]);
  rect(img, 64, 60, 54, 4, 1, [34, 211, 238, 160]);

  // Наколенники
  rect(img, 64, 4, 36, 4, 2, [139, 92, 246, 210]);
  rect(img, 64, 8, 36, 4, 1, [167, 139, 250, 140]);
  rect(img, 64, 4, 52, 4, 2, [139, 92, 246, 210]);
  rect(img, 64, 8, 52, 4, 1, [167, 139, 250, 140]);

  return img;
}

function cape() {
  const img = canvas(64, 32);

  // Внешняя сторона плаща: (1,1) 10x16
  gradient(img, 64, 1, 1, 10, 16, [21, 14, 52], [16, 58, 92]);
  // Внутренняя сторона: (12,1) 10x16
  gradient(img, 64, 12, 1, 10, 16, [17, 12, 40], [12, 42, 66]);

  const stars = [
    [3, 3], [6, 5], [8, 3], [2, 7], [5, 9], [8, 10], [4, 12], [7, 14], [9, 6], [3, 15],
  ];
  for (const [x, y] of stars) {
    pixel(img, 64, 1 + x, 1 + y, [255, 255, 255, 210]);
    pixel(img, 64, 12 + x, 1 + y, [255, 255, 255, 150]);
  }

  // Орбитальный символ
  rect(img, 64, 5, 6, 2, 2, CYAN);
  rect(img, 64, 4, 7, 1, 1, CYAN_SOFT);
  rect(img, 64, 7, 7, 1, 1, CYAN_SOFT);
  rect(img, 64, 5, 8, 2, 1, VIOLET);
  rect(img, 64, 3, 4, 1, 1, PINK);
  rect(img, 64, 8, 11, 1, 1, PINK);

  // Нижняя кромка
  rect(img, 64, 1, 16, 10, 1, [120, 92, 255, 220]);
  rect(img, 64, 12, 16, 10, 1, [80, 60, 180, 160]);

  return img;
}

for (const [name, width, height, image] of [
  ['demo-skin.png', 64, 64, baseSkin()],
  ['demo-cape.png', 64, 32, cape()],
]) {
  const file = path.join(outDir, name);
  fs.writeFileSync(file, encodePng(width, height, image));
  console.log(`created ${path.relative(rootDir, file)}`);
}
