import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const directory = new URL('../src/assets/brand/', import.meta.url);
const rasterSizes = [96, 180, 192, 512];
const faviconSizes = [16, 32, 48];
const options = process.argv.slice(2);
const check = options[0] === '--check';

if (options.length > 1 || (options.length === 1 && !check)) {
  throw new Error('Usage: node scripts/export-brand-raster.js [--check]');
}

function renderPng(svg, size) {
  return sharp(svg, { density: 288 }).resize(size, size).png().toBuffer();
}

function packFavicon(frames) {
  // An ICO header is followed by one 16-byte directory entry per PNG frame.
  const directoryEntrySize = 16;
  const headerSize = 6;
  const header = Buffer.alloc(headerSize + directoryEntrySize * frames.length);
  header.writeUInt16LE(1, 2); // ICO rather than cursor.
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;

  for (const [index, { size, png }] of frames.entries()) {
    const entry = headerSize + index * directoryEntrySize;
    header[entry] = size;
    header[entry + 1] = size;
    header.writeUInt16LE(1, entry + 4); // Colour planes.
    header.writeUInt16LE(32, entry + 6); // Bits per pixel.
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }

  return Buffer.concat([header, ...frames.map(({ png }) => png)]);
}

const [signalTile, favicon] = await Promise.all(
  ['signal-tile.svg', 'favicon.svg'].map((name) =>
    readFile(new URL(name, directory)),
  ),
);
const tileExports = await Promise.all(
  rasterSizes.map(async (size) => ({
    name: size === 180 ? 'apple-touch-icon.png' : `signal-tile-${size}.png`,
    bytes: await renderPng(signalTile, size),
  })),
);
const faviconFrames = await Promise.all(
  faviconSizes.map(async (size) => ({
    size,
    png: await renderPng(favicon, size),
  })),
);
const exports = [
  ...tileExports,
  { name: 'favicon.ico', bytes: packFavicon(faviconFrames) },
];

for (const { name, bytes } of exports) {
  const file = new URL(name, directory);
  if (!check) {
    await writeFile(file, bytes);
  } else if (!bytes.equals(await readFile(file))) {
    console.error(`${name} differs from the canonical SVG export.`);
    process.exitCode = 1;
  }
}

if (!process.exitCode) {
  console.log(
    check ? 'All five raster exports match.' : 'Wrote five raster exports.',
  );
}
