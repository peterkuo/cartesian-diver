// Museum-grade custom icon for Cartesian Diver:
// Sunlit warm alabaster studio rounded backdrop, borosilicate water jar with crimson rubber cap & brass collar,
// and cobalt Murano glass diver bulb with glistening internal air bubble & curved tail.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function number(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([number(data.length), input, number(crc32(input))]);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function mixRgb(c1, c2, t) {
  return [
    mix(c1[0], c2[0], t),
    mix(c1[1], c2[1], t),
    mix(c1[2], c2[2], t)
  ];
}

mkdirSync('icons', { recursive: true });

for (const n of [180, 192, 512]) {
  const data = Buffer.alloc((n * 3 + 1) * n);
  const px = 2.0 / n;

  for (let py = 0; py < n; py++) {
    const rowOff = py * (n * 3 + 1);
    data[rowOff] = 0;
    const uy = (py + 0.5) / n;
    const y = 1.0 - 2.0 * uy; // +1 top, -1 bottom

    for (let pxIdx = 0; pxIdx < n; pxIdx++) {
      const ux = (pxIdx + 0.5) / n;
      const x = 2.0 * ux - 1.0;

      // Warm studio background gradient
      const radBg = Math.hypot(x * 0.9, y - 0.08);
      let col = mixRgb([244, 240, 233], [218, 212, 201], clamp(radBg * 0.72, 0, 1));

      // Soft desk shadow under flared glass base
      const shD = Math.hypot(x / 0.48, (y + 0.79) / 0.085);
      const sh = (1 - smoothstep(0.2, 1.05, shD)) * 0.22;
      col = mixRgb(col, [42, 46, 54], sh);

      // Borosilicate jar silhouette: y in [-0.76, +0.62], rOut = 0.34 (flared to 0.42 at bottom)
      const flare = smoothstep(-0.62, -0.76, y) * 0.075;
      const rOut = 0.335 + flare;
      const dJarX = Math.abs(x) - rOut;
      const inJarY = y >= -0.76 && y <= 0.62;
      if (inJarY && dJarX < px * 1.5) {
        const cov = smoothstep(px * 1.2, -px * 1.2, dJarX);
        const xn = clamp(x / rOut, -1, 1);
        const cylZ = Math.sqrt(Math.max(0.02, 1 - xn * xn));
        // Crystal water & thick borosilicate wall refraction
        let glassCol = mixRgb([204, 224, 236], [238, 247, 252], Math.pow(cylZ, 0.55));
        if (y > 0.48) {
          // Headspace air above water meniscus
          glassCol = mixRgb([224, 227, 230], [246, 247, 248], cylZ);
        }
        // Water meniscus highlight line at y = 0.48
        const menD = Math.abs(y - (0.48 + 0.018 * xn * xn));
        const men = 1 - smoothstep(0.0, 0.018, menD);
        glassCol = mixRgb(glassCol, [160, 198, 222], men * 0.65);

        //Thick borosilicate side wall optical dark-light rim
        const wallRim = smoothstep(0.76, 0.96, Math.abs(xn));
        glassCol = mixRgb(glassCol, [120, 152, 174], wallRim * 0.55);
        // Left studio softbox specular streak
        const specL = Math.exp(-Math.pow((xn + 0.64) / 0.09, 2)) * smoothstep(-0.70, -0.55, y);
        glassCol = mixRgb(glassCol, [255, 255, 255], specL * 0.82);

        col = mixRgb(col, glassCol, cov);
      }

      // Murano glass diver inside water column: centered around (0, -0.02)
      // 1) Cobalt finial crown bead at (0, +0.25), r = 0.055
      const dBead = Math.hypot(x, y - 0.245) - 0.052;
      if (dBead < px * 1.5) {
        const cov = smoothstep(px * 1.2, -px * 1.2, dBead);
        const hl = Math.exp(-Math.hypot(x + 0.018, y - 0.263) * 28);
        let beadCol = mixRgb([18, 72, 192], [72, 148, 250], hl);
        col = mixRgb(col, beadCol, cov);
      }

      // 2) Blown teardrop diver glass bulb: y in [-0.18, +0.20]
      if (y >= -0.19 && y <= 0.21) {
        const t = clamp((y + 0.18) / 0.38, 0, 1);
        const rBulb = 0.145 * Math.sin(Math.pow(t, 0.68) * Math.PI) * (0.85 + 0.25 * t);
        const dBulb = Math.abs(x) - rBulb;
        if (rBulb > 0.005 && dBulb < px * 1.5) {
          const cov = smoothstep(px * 1.2, -px * 1.2, dBulb);
          const bxn = clamp(x / rBulb, -1, 1);
          const bz = Math.sqrt(Math.max(0.02, 1 - bxn * bxn));
          // Internal Boyle's-law air pocket above y = -0.02 vs cobalt-tinted water below y = -0.02!
          const menY = -0.015 + 0.012 * bxn * bxn;
          let bulbCol;
          if (y >= menY) {
            // Silvery TIR air bubble dome inside glass
            const tirRim = Math.pow(1 - bz, 1.8);
            bulbCol = mixRgb([232, 244, 252], [255, 255, 255], tirRim * 0.85);
          } else {
            // Flooded lower water pocket inside diver
            bulbCol = mixRgb([56, 128, 206], [132, 196, 242], bz * 0.8);
          }
          // Bright internal air-water meniscus ring
          const mLine = 1 - smoothstep(0.0, 0.018, Math.abs(y - menY));
          bulbCol = mixRgb(bulbCol, [24, 92, 196], mLine * 0.75);
          // Outer cobalt-trimmed glass wall & highlight
          const outerEdge = smoothstep(0.74, 0.98, Math.abs(bxn));
          bulbCol = mixRgb(bulbCol, [25, 86, 198], outerEdge * 0.72);
          const bSpec = Math.exp(-Math.pow((bxn + 0.48) / 0.14, 2)) * 0.7;
          bulbCol = mixRgb(bulbCol, [255, 255, 255], bSpec);
          col = mixRgb(col, bulbCol, cov);
        }
      }

      // 3) Curved helical glass tail below y = -0.17 to -0.35 + micro-bubbles
      if (y >= -0.37 && y <= -0.15) {
        const tt = clamp((-0.16 - y) / 0.19, 0, 1);
        const tailX = 0.068 * Math.sin(tt * Math.PI * 1.15);
        const dTail = Math.hypot(x - tailX, 0) - mix(0.032, 0.020, tt);
        // More accurate distance to curve
        const dCurve = Math.abs(x - tailX) - mix(0.032, 0.019, tt);
        if (dCurve < px * 1.4 && y >= -0.35 && y <= -0.16) {
          const cov = smoothstep(px * 1.2, -px * 1.2, dCurve);
          col = mixRgb(col, [26, 94, 208], cov * 0.88);
        }
      }
      // Two glistening micro-bubbles
      for (const [bx, by, br] of [[0.095, -0.41, 0.026], [0.055, -0.49, 0.019]]) {
        const db = Math.hypot(x - bx, y - by) - br;
        if (db < px * 1.3) {
          const cov = smoothstep(px * 1.1, -px * 1.1, db);
          col = mixRgb(col, [248, 253, 255], cov * 0.92);
        }
      }

      // Turned satin-brass cinch collar at y in [0.57, 0.65]
      const dCollar = Math.max(Math.abs(x) - 0.365, Math.abs(y - 0.61) - 0.042);
      if (dCollar < px * 1.4) {
        const cov = smoothstep(px * 1.2, -px * 1.2, dCollar);
        const bxn = clamp(x / 0.365, -1, 1);
        const brassHl = Math.exp(-Math.pow((bxn + 0.38) / 0.28, 2));
        let brassCol = mixRgb([138, 104, 46], [238, 206, 134], brassHl);
        brassCol = mixRgb(brassCol, [82, 58, 22], Math.pow(Math.abs(bxn), 2.4) * 0.6);
        col = mixRgb(col, brassCol, cov);
      }

      // Elastic crimson-burgundy natural-rubber diaphragm crown at y in [0.64, 0.76]
      if (y >= 0.63 && y <= 0.78 && Math.abs(x) <= 0.37) {
        const rx = x / 0.355;
        const topCapY = 0.745 - 0.038 * (1 - rx * rx); // subtle concave squeeze dimple!
        const dCap = Math.max(Math.abs(x) - 0.355, Math.max(y - topCapY, 0.642 - y));
        if (dCap < px * 1.4) {
          const cov = smoothstep(px * 1.2, -px * 1.2, dCap);
          const rubHl = Math.exp(-Math.pow((rx + 0.36) / 0.36, 2)) * 0.55;
          const rubCol = mixRgb([116, 28, 38], [186, 62, 74], rubHl);
          col = mixRgb(col, rubCol, cov);
        }
      }

      const off = rowOff + 1 + pxIdx * 3;
      data[off] = clamp(Math.round(col[0]), 0, 255);
      data[off + 1] = clamp(Math.round(col[1]), 0, 255);
      data[off + 2] = clamp(Math.round(col[2]), 0, 255);
    }
  }

  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([number(n), number(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
console.log('Generated cartesian-diver icons (180, 192, 512).');
