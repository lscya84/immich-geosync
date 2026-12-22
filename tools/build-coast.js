// Extract eastern ray crossings and nearby edges from GSHHG 2.3.7 gshhs_f.b.
// Coordinates are signed integers in millionths of a degree, big endian.
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');

function extract(data) {
  const chunks = [];

  for (let offset = 0; offset + 44 <= data.length;) {
    const count = data.readInt32BE(offset + 4);
    const level = data.readInt32BE(offset + 8) & 255;
    const east = data.readInt32BE(offset + 16);
    const south = data.readInt32BE(offset + 20);
    const north = data.readInt32BE(offset + 24);
    offset += 44;

    if (level === 2 && chunks.length) return Buffer.concat(chunks);

    if (count < 2 || offset + count * 8 > data.length) break;
    const start = offset;
    offset += count * 8;

    if (level !== 1 || east < 123e6 || north < 31e6 || south > 44e6) continue;
    let previous = offset - 8;

    for (let p = start; p < offset; p += 8) {
      const a = data.readInt32BE(previous);
      const b = data.readInt32BE(previous + 4);
      const x = data.readInt32BE(p);
      const y = data.readInt32BE(p + 4);

      if (Math.max(x, a) >= 123e6 && Math.max(x, a) < 180e6 &&
          Math.max(y, b) >= 31.9e6 && Math.min(y, b) <= 43.1e6) {
        chunks.push(data.subarray(previous, previous + 8), data.subarray(p, p + 8));
      }

      previous = p;
    }
  }

  throw new Error('Incomplete GSHHG land polygons');
}

const edges = extract(fs.readFileSync(process.argv[2]));

fs.writeFileSync(path.join(__dirname, '../lib/coast/edges.gz'), gzipSync(edges, { level: 9 }));
