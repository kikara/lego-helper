import {
  PALETTE,
  DIFFICULTIES,
  THEMES,
  brickColorHex,
  brickColorName,
  describePart,
  formatStepWord,
  formatPieceWord
} from './geometry.js';

export const ICONS = {
  arrowRight: '<path d="M4.5 12h15M13 6l6 6-6 6"/>',
  arrowLeft: '<path d="M19.5 12h-15M11 6l-6 6 6 6"/>',
  arrowDown: '<path d="M12 4.5v15M6 13l6 6 6-6"/>',
  replay: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4.5V10h5.5"/>',
  orbit: '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6"/><path d="M20.5 4v5h-5"/><circle cx="12" cy="12" r="2.2"/>',
  check: '<path d="M5 12.6l4.4 4.4L19 7.6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  star: '<path d="M12 3.2l2.7 5.4 6 .9-4.3 4.2 1 6-5.4-2.9-5.4 2.9 1-6L3.3 9.5l6-.9z"/>',
  sparkles: '<path d="M11 3.5l1.8 4.7L17.5 10l-4.7 1.8L11 16.5l-1.8-4.7L4.5 10l4.7-1.8z"/><path d="M18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>',
  camera: '<path d="M4 8h3l1.5-2.2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.3" r="3.4"/>',
  play: '<path d="M8 5.2l10.5 6.8L8 18.8z"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  book: '<path d="M4 5.5c2.8-.8 5.4-.6 8 1 2.6-1.6 5.2-1.8 8-1v13c-2.8-.8-5.4-.6-8 1-2.6-1.6-5.2-1.8-8-1z"/><path d="M12 6.5v13"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10 11v5M14 11v5"/>',
  upload: '<path d="M12 16V4.5M7.5 9L12 4.5 16.5 9"/><path d="M5 16.5v2.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2.5"/>',
  download: '<path d="M12 4v11.5M7.5 11L12 15.5 16.5 11"/><path d="M5 20h14"/>',
  swap: '<path d="M7 7h11l-3.2-3.2M17 17H6l3.2 3.2"/>',
  save: '<path d="M5 4.5h11l3 3v12H5z"/><path d="M8 4.5V11h8V4.5M8 19.5V14h8v5.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.2"/>',
  hand: '<path d="M8.5 12V5.5a1.5 1.5 0 0 1 3 0V10M11.5 10V4.2a1.5 1.5 0 0 1 3 0V10M14.5 10V5.2a1.5 1.5 0 0 1 3 0V13c0 3.5-2.2 6.5-5.8 6.5-2.7 0-4.2-1.2-5.7-3.4L4.2 13a1.5 1.5 0 0 1 2.4-1.8l1.9 2.1"/>',
  rotate: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5V10h5.5"/>',
  back: '<path d="M10 5l-7 7 7 7M3 12h18"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="8.5" cy="9.5" r="1.7"/><path d="M4.5 17l5-4.5 3.5 3 3-2.5 4 3.5"/>',
  stud: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.5 15.5L20 20"/>',
  bolt: '<path d="M13.2 2.8L4.8 13.4h6.1l-.9 7.8 8.4-10.6h-6.1z"/>',
  box: '<path d="M4 7.5l8-4 8 4v9l-8 4-8-4z"/><path d="M4 7.5l8 4 8-4M12 11.5v9"/>'
};

export function icon(name, className = 'icon') {
  const content = ICONS[name] || '';
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function studWord(count) {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return 'штырёк';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'штырька';
  return 'штырьков';
}

export function formatStuds(count) {
  return `${count} ${studWord(count)}`;
}

export { formatStepWord, formatPieceWord };

/** Осветляет (percent > 0) или затемняет (percent < 0) HEX-цвет. */
export function shade(hex, percent) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  const amount = Math.round(2.55 * percent);
  const r = Math.min(255, Math.max(0, (num >> 16) + amount));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + amount));
  const b = Math.min(255, Math.max(0, (num & 0xff) + amount));
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** Визуальная деталь для списка: вид сверху с настоящими штырьками w×d. */
export function brickChip(part) {
  const color = brickColorHex(part);
  const maxSide = Math.max(part.w, part.d);
  const cell = maxSide > 8 ? Math.max(3, Math.floor(48 / maxSide)) : Math.max(6, Math.min(16, Math.floor(54 / maxSide)));
  const light = shade(color, 14);
  const dark = shade(color, -18);
  const shapeClass = part.shape ? ` brick-chip--${part.shape}` : '';
  const studs = Array.from({ length: part.w * part.d }, () => '<i class="chip-stud"></i>').join('');
  return `
    <span class="brick-chip ${part.kind === 'base' ? 'brick-chip--base' : ''}${shapeClass}" aria-hidden="true"
      style="--cols:${part.w}; --rows:${part.d}; --chip-cell:${cell}px; --chip:${color}; --chip-light:${light}; --chip-dark:${dark};">
      <span class="brick-chip-body">${studs}</span>
    </span>`;
}

export function partMarkup(part) {
  const colorName = brickColorName(part);
  const sourceName = part.partId ? ` · № ${part.partNumber}` : '';
  return `
    <li class="part-row">
      ${brickChip(part)}
      <span class="part-info">
        <b>${escapeHtml(describePart(part))}</b>
        <small>${escapeHtml(colorName)}${escapeHtml(sourceName)}</small>
      </span>
      <span class="part-qty" aria-label="Количество: ${part.count}">×${part.count}</span>
    </li>`;
}

export function difficultyStars(level) {
  const stars = DIFFICULTIES[level]?.stars || 1;
  return Array.from({ length: 3 }, (_, index) => `<span class="diff-dot ${index < stars ? 'is-on' : ''}"></span>`).join('');
}

export function brandMark(extraClass = '') {
  return `
    <svg class="brand-mark ${extraClass}" viewBox="0 0 52 52" aria-hidden="true">
      <rect x="4" y="24" width="44" height="22" rx="7" fill="#FF6A55"/>
      <circle cx="14" cy="24" r="4.4" fill="#FF8E7E"/><circle cx="26" cy="24" r="4.4" fill="#FF8E7E"/><circle cx="38" cy="24" r="4.4" fill="#FF8E7E"/>
      <rect x="12" y="7" width="28" height="19" rx="6" fill="#FFC83D"/>
      <circle cx="20.5" cy="7" r="3.8" fill="#FFE08A"/><circle cx="31.5" cy="7" r="3.8" fill="#FFE08A"/>
      <circle cx="14" cy="35" r="2.3" fill="#fff" fill-opacity=".5"/><circle cx="38" cy="35" r="2.3" fill="#fff" fill-opacity=".5"/>
    </svg>`;
}

/** Декоративные иллюстрации для обложек карточек (тема модели). */
export function themeDoodle(theme) {
  if (theme === 'meadow') {
    return `
      <svg class="art-doodle" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <circle cx="332" cy="56" r="42" fill="#FFF7CF" opacity=".85"/>
        <g fill="#FFFFFF" opacity=".72">
          <ellipse cx="64" cy="62" rx="34" ry="16"/><ellipse cx="92" cy="52" rx="26" ry="18"/><ellipse cx="114" cy="64" rx="26" ry="13"/>
          <ellipse cx="252" cy="44" rx="24" ry="11"/><ellipse cx="272" cy="38" rx="18" ry="12"/><ellipse cx="288" cy="46" rx="18" ry="9"/>
        </g>
        <path d="M0 252 C70 220 132 236 196 254 C262 272 330 230 400 246 L400 300 L0 300Z" fill="#5FC389" opacity=".42"/>
        <path d="M0 270 C88 250 160 278 236 268 C300 260 350 258 400 270 L400 300 L0 300Z" fill="#2FA35F" opacity=".3"/>
        <g stroke="#1F7A55" stroke-width="4" stroke-linecap="round" opacity=".6">
          <path d="M38 252 Q40 230 52 218"/><path d="M362 248 Q356 228 344 220"/><path d="M330 262 Q330 246 338 238"/>
        </g>
        <g fill="#FF73A8"><circle cx="52" cy="214" r="6"/><circle cx="45" cy="222" r="6"/><circle cx="59" cy="222" r="6"/><circle cx="52" cy="228" r="5"/></g>
        <circle cx="52" cy="221" r="4" fill="#FFD23F"/>
        <g fill="#FFD23F"><circle cx="344" cy="216" r="5"/><circle cx="338" cy="223" r="5"/><circle cx="350" cy="223" r="5"/></g>
        <circle cx="344" cy="222" r="3.5" fill="#FF8B3D"/>
        <g fill="#1CA7A2" opacity=".35"><circle cx="148" cy="278" r="5"/><circle cx="158" cy="278" r="5"/><circle cx="168" cy="278" r="5"/></g>
      </svg>`;
  }
  if (theme === 'ocean') {
    return `
      <svg class="art-doodle" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <circle cx="76" cy="58" r="36" fill="#FFF2B8" opacity=".92"/>
        <g fill="#FFFFFF" opacity=".8">
          <ellipse cx="300" cy="58" rx="38" ry="16"/><ellipse cx="328" cy="48" rx="26" ry="18"/><ellipse cx="350" cy="60" rx="24" ry="12"/>
          <ellipse cx="190" cy="38" rx="24" ry="10"/><ellipse cx="208" cy="32" rx="16" ry="11"/><ellipse cx="224" cy="39" rx="15" ry="8"/>
        </g>
        <g fill="none" stroke="#1D5FA8" stroke-width="3.2" stroke-linecap="round" opacity=".5">
          <path d="M116 130 q7 -8 14 0 q7 -8 14 0"/><path d="M272 104 q6 -7 12 0 q6 -7 12 0"/>
        </g>
        <path d="M0 244 Q50 218 100 244 T200 244 T300 244 T400 244 L400 300 L0 300Z" fill="#FFFFFF" opacity=".42"/>
        <path d="M0 262 Q50 238 100 262 T200 262 T300 262 T400 262 L400 300 L0 300Z" fill="#2C86E0" opacity=".3"/>
        <path d="M0 280 Q50 258 100 280 T200 280 T300 280 T400 280 L400 300 L0 300Z" fill="#1D5FA8" opacity=".28"/>
        <g fill="#FFFFFF" opacity=".65"><circle cx="38" cy="252" r="4"/><circle cx="46" cy="252" r="4"/><circle cx="54" cy="252" r="4"/><circle cx="350" cy="242" r="4"/><circle cx="358" cy="242" r="4"/></g>
      </svg>`;
  }
  return `
    <svg class="art-doodle" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <circle cx="328" cy="64" r="52" fill="#FFF2B8" opacity=".9"/>
      <circle cx="328" cy="64" r="70" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-dasharray="4 11" opacity=".6"/>
      <g fill="#FFFFFF" opacity=".55">
        <ellipse cx="64" cy="58" rx="32" ry="14"/><ellipse cx="88" cy="50" rx="22" ry="15"/><ellipse cx="103" cy="60" rx="20" ry="10"/>
      </g>
      <path d="M0 250 C70 210 130 224 196 248 C266 274 330 226 400 238 L400 300 L0 300Z" fill="#C95A1E" opacity=".22"/>
      <path d="M0 272 C92 246 170 272 250 262 C310 254 358 254 400 264 L400 300 L0 300Z" fill="#9E3E14" opacity=".2"/>
      <g fill="#FFF8EA" opacity=".75">
        <path d="M44 96 l4.2 8.5 9.4 1.4-6.8 6.6 1.6 9.3-8.4-4.4-8.4 4.4 1.6-9.3-6.8-6.6 9.4-1.4z"/>
      </g>
      <g fill="#FFD23F" opacity=".85">
        <path d="M356 150 l3 6.2 6.9 1-5 4.8 1.2 6.8-6.1-3.2-6.1 3.2 1.2-6.8-5-4.8 6.9-1z"/>
      </g>
      <g fill="none" stroke="#8F3F16" stroke-width="3.2" stroke-linecap="round" opacity=".45">
        <path d="M62 230 q-10 -18 2 -34 q12 12 2 30"/><path d="M74 232 q2 -22 18 -28 q0 18 -14 28"/>
        <path d="M334 226 q-8 -18 4 -32 q10 12 0 30"/><path d="M346 228 q4 -18 18 -22 q-2 16 -14 24"/>
      </g>
    </svg>`;
}

export const THEME_LABELS = Object.fromEntries(Object.entries(THEMES).map(([key, value]) => [key, value.name]));
