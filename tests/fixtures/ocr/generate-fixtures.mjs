import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const EXPECTED = JSON.parse(readFileSync(join(FIXTURE_DIR, "expected.json"), "utf8"));

const BASE_STYLE = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1080px;
    height: 1920px;
    font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
`;

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function renderTrTopArtists() {
  const items = EXPECTED.trTopArtists.topArtists
    .map(
      (name, idx) => `
      <div class="row">
        <span class="rank">${idx + 1}.</span>
        <span class="name">${escapeHtml(name)}</span>
      </div>`,
    )
    .join("\n");

  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body {
      background: linear-gradient(160deg, #101418 0%, #17241E 100%);
      color: #FFFFFF;
      padding: 130px 92px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .kicker { font-size: 32px; font-weight: 700; color: #1ED760; letter-spacing: 2px; margin-bottom: 24px; }
    h1 { font-size: 64px; font-weight: 800; line-height: 1.15; margin-bottom: 90px; }
    .list { display: flex; flex-direction: column; gap: 58px; }
    .row { display: flex; align-items: baseline; gap: 28px; }
    .rank { font-size: 56px; font-weight: 800; color: #1ED760; width: 70px; }
    .name { font-size: 56px; font-weight: 700; color: #FFFFFF; }
    footer { font-size: 30px; font-weight: 700; color: #B3B3B3; letter-spacing: 3px; }
  </style></head>
  <body>
    <div>
      <div class="kicker">2026 WRAPPED</div>
      <h1>En çok dinlediğin sanatçılar</h1>
      <div class="list">${items}</div>
    </div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

function renderTrTopSongs() {
  const items = EXPECTED.trTopSongs.topTracks
    .map(
      (track, idx) => `
      <div class="item">
        <div class="title-row"><span class="rank">${idx + 1}.</span> ${escapeHtml(track.title)}</div>
        <div class="artist">${escapeHtml(track.artist)}</div>
      </div>`,
    )
    .join("\n");

  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body {
      background: linear-gradient(155deg, #1B1035 0%, #2C1654 100%);
      color: #FFFFFF;
      padding: 120px 92px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .kicker { font-size: 32px; font-weight: 700; color: #F59E0B; letter-spacing: 2px; margin-bottom: 24px; }
    h1 { font-size: 62px; font-weight: 800; line-height: 1.15; margin-bottom: 72px; }
    .list { display: flex; flex-direction: column; gap: 54px; }
    .title-row { font-size: 50px; font-weight: 800; color: #FFFFFF; line-height: 1.25; }
    .rank { color: #F59E0B; margin-right: 12px; }
    .artist { font-size: 38px; font-weight: 500; color: #E5DDF5; margin-top: 10px; padding-left: 62px; }
    footer { font-size: 30px; font-weight: 700; color: #C4B5FD; letter-spacing: 3px; }
  </style></head>
  <body>
    <div>
      <div class="kicker">2026 WRAPPED</div>
      <h1>En çok dinlediğin şarkılar</h1>
      <div class="list">${items}</div>
    </div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

function renderTrMinutesGenre() {
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body {
      background: linear-gradient(150deg, #0D2622 0%, #103A33 100%);
      color: #FFFFFF;
      padding: 140px 92px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .kicker { font-size: 32px; font-weight: 700; color: #34D399; letter-spacing: 2px; margin-bottom: 60px; }
    .section { margin-bottom: 140px; }
    .label { font-size: 46px; font-weight: 700; color: #A7F3D0; margin-bottom: 24px; }
    .big-num { font-size: 132px; font-weight: 900; color: #FFFFFF; letter-spacing: 2px; }
    .sub { font-size: 40px; color: #D1FAE5; margin-top: 20px; }
    .genre { font-size: 84px; font-weight: 800; color: #FFFFFF; }
    footer { font-size: 30px; font-weight: 700; color: #6EE7B7; letter-spacing: 3px; }
  </style></head>
  <body>
    <div>
      <div class="kicker">2026 WRAPPED</div>
      <div class="section">
        <div class="label">Dinleme Dakikası</div>
        <div class="big-num">48.275</div>
        <div class="sub">Bu yıl 48.275 dakika dinledin</div>
      </div>
      <div class="section">
        <div class="label">En Sevdiğin Tür</div>
        <div class="genre">${escapeHtml(EXPECTED.trMinutesGenre.topGenre)}</div>
      </div>
    </div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

function renderEnSummary() {
  const artists = EXPECTED.enSummary.topArtists
    .map((name, idx) => `<div class="item">${idx + 1}. ${escapeHtml(name)}</div>`)
    .join("\n");
  const songs = EXPECTED.enSummary.topTracks
    .map((track, idx) => `<div class="item">${idx + 1}. ${escapeHtml(track.title)}</div>`)
    .join("\n");

  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body {
      background: #14141F;
      color: #FFFFFF;
      padding: 130px 76px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .brand { font-size: 36px; font-weight: 800; color: #1ED760; letter-spacing: 3px; margin-bottom: 90px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; column-gap: 56px; row-gap: 110px; }
    .heading { font-size: 36px; font-weight: 800; color: #F472B6; margin-bottom: 34px; }
    .item { font-size: 34px; font-weight: 700; color: #FFFFFF; line-height: 1.8; }
    .metric { font-size: 62px; font-weight: 900; color: #FFFFFF; }
    footer { font-size: 30px; font-weight: 700; color: #94A3B8; letter-spacing: 2px; }
  </style></head>
  <body>
    <div>
      <div class="brand">2026 WRAPPED</div>
      <div class="grid">
        <div>
          <div class="heading">Top Artists</div>
          ${artists}
        </div>
        <div>
          <div class="heading">Top Songs</div>
          ${songs}
        </div>
        <div>
          <div class="heading">Minutes Listened</div>
          <div class="metric">34,820</div>
        </div>
        <div>
          <div class="heading">Top Genre</div>
          <div class="metric">${escapeHtml(EXPECTED.enSummary.topGenre)}</div>
        </div>
      </div>
    </div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

function renderEnColorfulMinutes() {
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body {
      background: #9D174D;
      color: #FEF08A;
      padding: 160px 96px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .kicker { font-size: 34px; font-weight: 800; letter-spacing: 3px; }
    h1 { font-size: 68px; font-weight: 800; margin-top: 90px; }
    .num { font-size: 144px; font-weight: 900; margin-top: 40px; }
    .sub { font-size: 42px; font-weight: 700; margin-top: 32px; }
    footer { font-size: 30px; font-weight: 700; letter-spacing: 3px; }
  </style></head>
  <body>
    <div>
      <div class="kicker">2025 WRAPPED</div>
      <h1>Minutes Listened</h1>
      <div class="num">61,490</div>
      <div class="sub">You listened for 61,490 minutes</div>
    </div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

function renderNotWrapped() {
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body {
      background: #FAF9F6;
      color: #1F2937;
      padding: 160px 100px;
    }
    h1 { font-size: 68px; font-weight: 800; margin-bottom: 72px; }
    .item { font-size: 48px; line-height: 2; }
    .note { font-size: 34px; color: #6B7280; margin-top: 90px; }
  </style></head>
  <body>
    <h1>Alışveriş Listesi</h1>
    <div class="item">1. Süt</div>
    <div class="item">2. Ekmek</div>
    <div class="item">3. Yumurta</div>
    <div class="note">Akşam uğramayı unutma</div>
  </body></html>`;
}

const FIXTURES = [
  { file: EXPECTED.trTopArtists.file, html: renderTrTopArtists() },
  { file: EXPECTED.trTopSongs.file, html: renderTrTopSongs() },
  { file: EXPECTED.trMinutesGenre.file, html: renderTrMinutesGenre() },
  { file: EXPECTED.enSummary.file, html: renderEnSummary() },
  { file: EXPECTED.enColorfulMinutes.file, html: renderEnColorfulMinutes() },
  { file: EXPECTED.notWrapped.file, html: renderNotWrapped() },
];

async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    for (const fixture of FIXTURES) {
      await page.setContent(fixture.html, { waitUntil: "load" });
      const outPath = join(FIXTURE_DIR, fixture.file);
      await page.screenshot({ path: outPath, type: "png" });
      console.log(`[ocr-fixtures] generated ${fixture.file}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
