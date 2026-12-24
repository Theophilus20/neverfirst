/** Writes every logo file from the same geometry the site animates: node scripts/brand.mjs */
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { flaps, LOGO_OPEN, openingRadius } from '../lib/flaps.ts';
import { WORDMARK_BOX, WORDMARK_PATH } from '../lib/wordmark.ts';

const INK = '#1b1830';
const SUN = '#ffcf33';
const BERRY = '#d6246e';
const light = { flap: INK, shade: BERRY, heart: SUN, text: INK };
const dark = { flap: SUN, shade: BERRY, heart: '#ffffff', text: '#ffffff' };
const onSun = { flap: INK, shade: BERRY, heart: '#ffffff', text: INK };
const oneInk = { flap: INK, shade: INK, text: INK };

const mark = (c, seam) => {
  const id = `s${Math.round(seam * 10)}`;
  // Seams are cut out of the shape, so the mark sits on any background.
  const cuts = flaps(LOGO_OPEN).map((f) => `<path d="${f.shape}"/>`).join('');
  return `${c.heart ? `<circle r="${(openingRadius(LOGO_OPEN) * 0.93).toFixed(1)}" fill="${c.heart}"/>` : ''}<mask id="${id}" maskUnits="userSpaceOnUse" x="-110" y="-110" width="220" height="220"><g fill="#fff" stroke="#000" stroke-width="${seam}" stroke-linejoin="round">${cuts}</g></mask><g mask="url(#${id})">${flaps(LOGO_OPEN).map((f) => `<path d="${f.shape}" fill="${c.flap}"/><path d="${f.shade}" fill="${c.shade}"/>`).join('')}</g>`;
};
const svg = (box, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${body}</svg>\n`;
const markSvg = (c, seam = 5) => svg('-104 -104 208 208', mark(c, seam));

const [wx, wy, ww, wh] = WORDMARK_BOX;
const k = 0.16;
const lockup = (c) => `${mark(c, 5)}<path transform="translate(${(138 - wx * k).toFixed(1)} ${(-(wy + wh / 2) * k + 8).toFixed(1)}) scale(${k})" d="${WORDMARK_PATH}" fill="${c.text}"/>`;
const width = Math.ceil(104 + 138 + ww * k + 6);
const logoSvg = (c) => svg(`-104 -104 ${width} 208`, lockup(c));

const root = new URL('../', import.meta.url);
const save = (path, data) => writeFile(new URL(path, root), data);
const png = (source, w, options = {}) => sharp(Buffer.from(source), { density: 300 }).resize({ width: w, ...options }).png().toBuffer();
await mkdir(new URL('public/brand/', root), { recursive: true });

await save('public/brand/mark.svg', markSvg(light));
await save('public/brand/mark-on-dark.svg', markSvg(dark));
await save('public/brand/mark-one-colour.svg', markSvg(oneInk));
await save('public/brand/logo.svg', logoSvg(light));
await save('public/brand/logo-on-dark.svg', logoSvg(dark));
await save('public/brand/logo.png', await png(logoSvg(light), 1600));
await save('public/brand/logo-on-dark.png', await png(logoSvg(dark), 1600));

const tile = (size, scale, radius) => svg(`0 0 ${size} ${size}`, `<rect width="${size}" height="${size}" rx="${radius}" fill="${SUN}"/><g transform="translate(${size / 2} ${size / 2}) scale(${scale})">${mark(onSun, 8)}</g>`);
await save('app/icon.svg', tile(256, 1.1, 48));
await save('app/apple-icon.png', await png(tile(180, 0.72, 0), 180));
await save('public/brand/avatar.png', await png(tile(512, 2, 0), 512));

const card = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="${SUN}"/><g transform="translate(985 315) scale(3.3)">${mark(onSun, 3)}</g><path transform="translate(${80 - wx * 0.105} 350) scale(.105)" d="${WORDMARK_PATH}" fill="${INK}"/></svg>`;
await save('app/opengraph-image.png', await png(card, 1200));
console.log('Brand files written.');
