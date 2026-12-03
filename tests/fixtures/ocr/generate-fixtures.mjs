import { readFileSync, writeFileSync } from "node:fs";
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

// Spotify Wrapped 2026 "My Top Songs" düzeni: solda ince sıra rakamı, değişen genişlikte kapaklar,
// kapağa göre kayan (staggered) kalın başlık + altında ince sanatçı satırı, koyu zemin, pembe yazı.
function render2026TopSongs() {
  const covers = [
    "linear-gradient(180deg, #7DB8F0 0%, #A7D3F5 45%, #3E7D3A 46%, #1F4D1E 100%)",
    "radial-gradient(circle at 45% 40%, #1A1A1A 0 30%, #6B8E23 31% 100%)",
    "#050505",
    "#F4F4F4",
    "repeating-linear-gradient(35deg, #C9B8D9 0 14px, #3A3346 14px 30px, #8E7FA3 30px 44px)",
  ];
  const widths = [246, 222, 198, 172, 148];
  const rowHeights = [246, 222, 198, 172, 148];
  const rows = EXPECTED.en2026TopSongs.topTracks
    .map(
      (track, idx) => `
      <div class="row" style="height:${rowHeights[idx]}px">
        <span class="rank">${idx + 1}</span>
        <div class="cover" style="width:${widths[idx]}px;height:${rowHeights[idx]}px;background:${covers[idx]}"></div>
        <div class="meta">
          <div class="title">${escapeHtml(track.title)}</div>
          <div class="artist">${escapeHtml(track.artist)}</div>
        </div>
      </div>`,
    )
    .join("\n");

  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body {
      background:
        radial-gradient(ellipse 70% 22% at 30% 6%, rgba(80,200,255,0.95), transparent 70%),
        radial-gradient(ellipse 60% 18% at 60% 10%, rgba(40,230,120,0.85), transparent 70%),
        radial-gradient(ellipse 80% 30% at 20% 16%, rgba(230,90,90,0.55), transparent 75%),
        #221F1F;
      color: #F4A59A;
      position: relative;
    }
    h1 { position: absolute; top: 386px; width: 100%; text-align: center; font-size: 50px; font-weight: 900; letter-spacing: -1px; }
    .list { position: absolute; top: 506px; left: 0; right: 0; }
    .row { position: relative; display: flex; align-items: center; }
    .rank { position: absolute; left: 80px; font-size: 44px; font-weight: 300; }
    .cover { position: absolute; left: 140px; top: 0; }
    .meta { position: absolute; top: 50%; transform: translateY(-50%); }
    .title { font-size: 38px; font-weight: 900; letter-spacing: 0.5px; }
    .artist { font-size: 34px; font-weight: 400; margin-top: 4px; }
    footer { position: absolute; bottom: 52px; right: 66px; font-size: 44px; font-weight: 700; }
  </style></head>
  <body>
    <h1>My Top Songs</h1>
    <div class="list">${rows}</div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
    <script>
      document.querySelectorAll(".row").forEach((row) => {
        const cover = row.querySelector(".cover");
        row.querySelector(".meta").style.left = (140 + cover.offsetWidth + 32) + "px";
      });
    </script>
  </body></html>`;
}

// Spotify Wrapped 2026 "My Top Artists" düzeni: üstte eğik sanatçı kartları (dar yazı tipi ad,
// TOP FAN %, GLOBAL FAN # büyük sayılar, dikey 2026WRAPPED şeridi), altta ortalı kayan sıralı liste.
function render2026TopArtists() {
  const data = EXPECTED.en2026TopArtists;
  const cardPositions = [
    { left: 150, top: 240, rotate: -4 },
    { left: 550, top: 290, rotate: 3 },
    { left: 80, top: 800, rotate: 2 },
    { left: 400, top: 800, rotate: -2 },
    { left: 690, top: 810, rotate: 4 },
  ];
  const ordinals = ["1ST", "2ND", "3RD", "4TH", "5TH"];
  const cards = data.topArtists
    .map((name, idx) => {
      const pos = cardPositions[idx];
      return `
      <div class="card" style="left:${pos.left}px;top:${pos.top}px;transform:rotate(${pos.rotate}deg)">
        <div class="photo"></div>
        <div class="cname">${escapeHtml(name)}</div>
        <div class="stats">
          <div><div class="label">TOP FAN %</div><div class="big">${data.cardTopFanPercents[idx]}</div></div>
          <div><div class="label">GLOBAL FAN #</div><div class="big">${data.cardGlobalFanNumbers[idx]}</div></div>
        </div>
        <div class="strip"><span>2026WRAPPED</span><small>${ordinals[idx]} TOP ARTIST</small></div>
      </div>`;
    })
    .join("\n");
  const offsets = [-40, 50, -20, 30, 10];
  const list = data.topArtists
    .map(
      (name, idx) => `
      <div class="lrow" style="transform:translateX(${offsets[idx]}px)">
        <span class="lrank">${idx + 1}</span><span class="lname">${escapeHtml(name)}</span>
      </div>`,
    )
    .join("\n");

  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body {
      background: radial-gradient(ellipse 90% 60% at 50% 100%, #4B3C9E, transparent 70%), #24203F;
      color: #A99CFF;
      position: relative;
    }
    h1 { position: absolute; top: 130px; width: 100%; text-align: center; font-size: 50px; font-weight: 900; letter-spacing: -1px; }
    .card {
      position: absolute; width: 360px; height: 470px; border-radius: 40px;
      background: #0E0D12; color: #FFFFFF; overflow: hidden;
      box-shadow: 0 18px 40px rgba(0,0,0,0.6);
    }
    .photo {
      position: absolute; left: 30px; top: 40px; width: 230px; height: 230px; border-radius: 50%;
      background: repeating-radial-gradient(circle at 40% 35%, #DADADA 0 6px, #6B6B6B 6px 13px, #B8B8B8 13px 19px);
      border: 6px solid #C8C8C8;
    }
    .cname {
      position: absolute; left: 30px; top: 320px; font-family: "Arial Narrow", "Helvetica Neue", Arial, sans-serif;
      font-stretch: condensed; font-size: 56px; font-weight: 700; letter-spacing: -2px;
    }
    .stats { position: absolute; left: 30px; top: 400px; display: flex; gap: 40px; border-top: 2px solid #FFFFFF; padding-top: 8px; width: 260px; }
    .label { font-size: 11px; font-weight: 800; letter-spacing: 0.5px; }
    .big { font-family: "Arial Narrow", Arial, sans-serif; font-stretch: condensed; font-size: 30px; font-weight: 700; }
    .strip {
      position: absolute; right: 14px; top: 20px; width: 64px; height: 430px; border-radius: 16px;
      background: linear-gradient(180deg, #F2C14E, #8FB8F0 55%, #7FC24A);
      color: #101010; writing-mode: vertical-rl; display: flex; align-items: center; justify-content: space-between; padding: 14px 0;
    }
    .strip span { font-size: 34px; font-weight: 900; font-style: italic; }
    .strip small { font-size: 12px; font-weight: 600; letter-spacing: 1px; }
    .list { position: absolute; top: 1320px; width: 100%; display: flex; flex-direction: column; align-items: center; gap: 40px; }
    .lrow { display: flex; align-items: center; gap: 46px; }
    .lrank { font-size: 34px; font-weight: 400; }
    .lname { font-size: 38px; font-weight: 900; letter-spacing: 0.5px; }
    footer { position: absolute; bottom: 52px; right: 66px; font-size: 44px; font-weight: 700; }
  </style></head>
  <body>
    <h1>My Top Artists</h1>
    ${cards}
    <div class="list">${list}</div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

// Maskeleme regresyonu: kalın ve çok büyük dakika rakamları (yoğun bloklar kapak sanılmamalı)
function renderBigBoldMinutes() {
  const data = EXPECTED.enBigBoldMinutes;
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: linear-gradient(160deg, #101418, #17241E); color: #FFFFFF; position: relative; }
    .k { position: absolute; top: 300px; left: 80px; font-size: 56px; font-weight: 800; }
    .n { position: absolute; top: 700px; left: 60px; font-size: 180px; font-weight: 900; letter-spacing: -4px; }
    .s { position: absolute; top: 1300px; left: 80px; font-size: 48px; font-weight: 700; }
  </style></head>
  <body>
    <div class="k">Minutes Listened</div>
    <div class="n">${escapeHtml(data.minutesText)}</div>
    <div class="s">That's 33 days</div>
  </body></html>`;
}

// Maskeleme regresyonu: düz renkli panel üstündeki sıralı liste (panel kapak sanılıp silinmemeli)
function renderPanelTopArtists() {
  const rows = EXPECTED.enPanelTopArtists.topArtists
    .map((name, idx) => `<div class="r">${idx + 1} ${escapeHtml(name)}</div>`)
    .join("\n");
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: #121212; color: #FFFFFF; position: relative; }
    .k { position: absolute; top: 300px; left: 80px; font-size: 64px; font-weight: 800; }
    .p { position: absolute; top: 500px; left: 80px; width: 920px; height: 700px; background: #1ED760; color: #000000; padding: 50px; }
    .r { font-size: 60px; font-weight: 800; line-height: 1.9; }
  </style></head>
  <body>
    <div class="k">Top Artists</div>
    <div class="p">${rows}</div>
  </body></html>`;
}

// Tek sanatçı kartı (TR): başlık tekil, ad büyük, altında hayran istatistikleri
function renderTrSingleArtist() {
  const name = EXPECTED.trSingleArtist.topArtists[0];
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: linear-gradient(160deg, #3B0D2E, #120914); color: #FFFFFF; position: relative; }
    .k { position: absolute; top: 260px; left: 0; width: 1080px; text-align: center; font-size: 52px; font-weight: 800; }
    .photo { position: absolute; top: 420px; left: 290px; width: 500px; height: 500px; border-radius: 50%;
      background: radial-gradient(circle at 35% 35%, #F59E0B, #7C2D12 70%); }
    .n { position: absolute; top: 1010px; left: 0; width: 1080px; text-align: center; font-size: 96px; font-weight: 900; }
    .s1 { position: absolute; top: 1220px; left: 0; width: 1080px; text-align: center; font-size: 40px; font-weight: 600; }
    .s2 { position: absolute; top: 1300px; left: 0; width: 1080px; text-align: center; font-size: 40px; font-weight: 600; }
    footer { position: absolute; bottom: 90px; left: 0; width: 1080px; text-align: center; font-size: 34px; font-weight: 700; }
  </style></head>
  <body>
    <div class="k">En Çok Dinlediğim Sanatçı</div>
    <div class="photo"></div>
    <div class="n">${escapeHtml(name)}</div>
    <div class="s1">En sadık hayranlarının %1'indesin</div>
    <div class="s2">Global hayran sıralaması: 4.812</div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

// Tek şarkı kartı (TR): başlık, şarkı adı, sanatçı, toplam çalma sayısı
function renderTrSingleSong() {
  const track = EXPECTED.trSingleSong.topTracks[0];
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: linear-gradient(160deg, #0B2A4A, #071423); color: #FFFFFF; position: relative; }
    .k { position: absolute; top: 260px; left: 0; width: 1080px; text-align: center; font-size: 52px; font-weight: 800; }
    .cover { position: absolute; top: 400px; left: 290px; width: 500px; height: 500px; background: linear-gradient(45deg, #22D3EE, #1E3A8A); }
    .t { position: absolute; top: 990px; left: 0; width: 1080px; text-align: center; font-size: 88px; font-weight: 900; }
    .a { position: absolute; top: 1110px; left: 0; width: 1080px; text-align: center; font-size: 48px; font-weight: 600; }
    .c { position: absolute; top: 1300px; left: 0; width: 1080px; text-align: center; font-size: 40px; font-weight: 600; }
    .cn { position: absolute; top: 1360px; left: 0; width: 1080px; text-align: center; font-size: 72px; font-weight: 900; }
    footer { position: absolute; bottom: 90px; left: 0; width: 1080px; text-align: center; font-size: 34px; font-weight: 700; }
  </style></head>
  <body>
    <div class="k">En Çok Dinlediğim Şarkı</div>
    <div class="cover"></div>
    <div class="t">${escapeHtml(track.title)}</div>
    <div class="a">${escapeHtml(track.artist)}</div>
    <div class="c">Toplam Çalma Sayısı</div>
    <div class="cn">312</div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

// Albüm listesi (TR): değer üretmemeli
function renderTrTopAlbums() {
  const rows = EXPECTED.trTopAlbums.albums
    .map((name, idx) => `<div class="r"><span class="rk">${idx + 1}</span><span class="cv"></span>${escapeHtml(name)}</div>`)
    .join("\n");
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: #1A1A2E; color: #FFFFFF; position: relative; }
    .k { position: absolute; top: 300px; left: 90px; font-size: 64px; font-weight: 800; }
    .l { position: absolute; top: 520px; left: 90px; }
    .r { display: flex; align-items: center; font-size: 56px; font-weight: 800; height: 190px; }
    .rk { width: 80px; }
    .cv { width: 150px; height: 150px; margin-right: 40px; background: linear-gradient(45deg, #E11D48, #F97316); }
    footer { position: absolute; bottom: 90px; left: 90px; font-size: 34px; font-weight: 700; }
  </style></head>
  <body>
    <div class="k">En Çok Dinlediğim Albümler</div>
    <div class="l">${rows}</div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
  </body></html>`;
}

// Spotify for Artists istatistik kartı (TR): değer üretmemeli
function renderTrForArtists() {
  const [listeners, hours, countries] = EXPECTED.trForArtists.stats;
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: #0F0F0F; color: #FFFFFF; position: relative; }
    .k { position: absolute; top: 280px; left: 90px; font-size: 60px; font-weight: 800; width: 900px; }
    .g { position: absolute; top: 640px; left: 90px; display: grid; grid-template-columns: 450px 450px; row-gap: 120px; }
    .v { font-size: 96px; font-weight: 900; }
    .lb { font-size: 44px; font-weight: 600; color: #B3B3B3; }
    footer { position: absolute; bottom: 90px; left: 90px; font-size: 40px; font-weight: 800; }
  </style></head>
  <body>
    <div class="k">Dinleyicilerimle geçen bir yıl</div>
    <div class="g">
      <div><div class="v">${escapeHtml(listeners)}</div><div class="lb">Dinleyici</div></div>
      <div><div class="v">${escapeHtml(hours)}</div><div class="lb">Saat</div></div>
      <div><div class="v">${escapeHtml(countries)}</div><div class="lb">Ülke</div></div>
    </div>
    <footer>Spotify for Artists</footer>
  </body></html>`;
}

// Uygulama içi özet (TR): durum çubuğu, kaplama düğmeleri, iki satıra kayan sütun etiketi,
// "." binlik ayraçlı dakika, sağ kenarda kesik komşu kart
function renderTrInappSummary() {
  const data = EXPECTED.trInappSummary;
  const artists = data.topArtists.map((name, idx) => `<div class="i">${idx + 1} ${escapeHtml(name)}</div>`).join("\n");
  const songs = data.topTracks.map((track, idx) => `<div class="i">${idx + 1} ${escapeHtml(track.title)}</div>`).join("\n");
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: #121212; color: #FFFFFF; position: relative; }
    .status { position: absolute; top: 40px; left: 110px; font-size: 34px; font-weight: 700; }
    .net { position: absolute; top: 40px; right: 120px; font-size: 32px; font-weight: 700; }
    .back { position: absolute; top: 250px; left: 60px; font-size: 44px; font-weight: 700; }
    .card { position: absolute; top: 380px; left: 60px; width: 760px; height: 1300px; border-radius: 20px;
      background: #262626; padding: 60px 40px; }
    .art { height: 420px; margin: 0 -10px 70px; border-radius: 4px;
      background: radial-gradient(ellipse at 30% 40%, #22D3EE 0%, #7C3AED 35%, #F97316 60%, #1F1F1F 80%); }
    .grid { display: grid; grid-template-columns: 330px 330px; column-gap: 40px; row-gap: 60px; color: #F4A8A0; }
    .h { font-size: 24px; font-weight: 500; margin-bottom: 14px; width: 220px; }
    .h.wide { width: 330px; }
    .i { font-size: 30px; font-weight: 800; line-height: 1.4; }
    .m { font-size: 52px; font-weight: 900; }
    .next { position: absolute; top: 380px; left: 860px; width: 400px; height: 620px; border-radius: 20px;
      background: radial-gradient(ellipse at 40% 30%, #F43F5E, #0EA5E9 55%, #111827 80%); padding: 260px 20px; font-size: 64px; font-weight: 900; color: #F4A8A0; }
    .next2 { position: absolute; top: 1040px; left: 860px; width: 400px; height: 640px; border-radius: 20px;
      background: radial-gradient(ellipse at 40% 30%, #84CC16, #7C3AED 55%, #111827 80%); padding: 260px 20px; font-size: 64px; font-weight: 900; color: #D9F99D; }
    .foot { position: absolute; top: 1720px; left: 60px; font-size: 30px; font-weight: 700; }
    .other { position: absolute; top: 1720px; left: 860px; font-size: 30px; font-weight: 700; white-space: nowrap; }
  </style></head>
  <body>
    <div class="status">02:03</div>
    <div class="net">5G 62</div>
    <div class="back">Özetine tekrar göz at</div>
    <div class="card">
      <div class="art"></div>
      <div class="grid">
        <div><div class="h">En Çok Dinlenen Sanatçılar</div>${artists}</div>
        <div><div class="h wide">En Çok Dinlenen Şarkılar</div>${songs}</div>
        <div><div class="h">Dinlenen Dakika</div><div class="m">${escapeHtml(data.minutesText)}</div></div>
        <div><div class="h wide">En Çok Dinlenen Tür</div><div class="m">${escapeHtml(data.topGenre)}</div></div>
      </div>
    </div>
    <div class="next">Gizli</div>
    <div class="next2">Dinlenen</div>
    <div class="foot">Kısa özetin</div>
    <div class="other">Diğer hikaye</div>
  </body></html>`;
}

/**
 * İki sütunlu özet ızgarası, sütun aralığı dar: sağ sütun (sıra rakamı + kısa ad), sol sütunun en
 * uzun satırının sağ kenarından `gap` px sonra başlar. Sol değerin kırpması genişletilirse sağ
 * sütunun "3 Ef" parçasını yutabilir; satırlar birleşirse ortada sıra rakamı kalır. Konumlar yüklemede
 * ölçülerek yerleştirilir.
 */
function renderSummaryGrid(data) {
  const left = data.topArtists
    .map((name, idx) => `<div class="row L" style="top:${1112 + idx * 66}px"><span class="rank">${idx + 1}</span>${escapeHtml(name)}</div>`)
    .join("\n");
  const right = data.topTracks
    .map((track, idx) => `<div class="row R" style="top:${1112 + idx * 66}px"><span class="rank">${idx + 1}</span>${escapeHtml(track.title)}</div>`)
    .join("\n");
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: #1F1D1D; color: #F2958D; position: relative; }
    .h { position: absolute; font-size: 32px; font-weight: 400; white-space: nowrap; }
    .row { position: absolute; left: 80px; font-size: 44px; font-weight: 700; white-space: nowrap; }
    .rank { display: inline-block; width: 46px; }
    .big { position: absolute; font-size: 76px; font-weight: 800; letter-spacing: -2px; }
    .cover { position: absolute; left: 162px; top: 105px; width: 756px; height: 756px; background: #777777; }
    footer { position: absolute; bottom: 70px; right: 66px; font-size: 44px; font-weight: 700; }
  </style></head>
  <body>
    <div class="cover"></div>
    <div class="h" style="left:80px;top:1048px">${escapeHtml(data.headings[0])}</div>
    ${left}
    <div class="h R" style="top:1048px">${escapeHtml(data.headings[1])}</div>
    ${right}
    <div class="h" style="left:80px;top:1522px">${escapeHtml(data.headings[2])}</div>
    <div class="big" style="left:80px;top:1580px">${escapeHtml(data.minutesText)}</div>
    <div class="h R" style="top:1522px">${escapeHtml(data.headings[3])}</div>
    <div class="big R" style="top:1580px">${escapeHtml(data.topGenre)}</div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
    <script>
      (() => {
        const end = Math.max(...[...document.querySelectorAll(".L")].map((el) => el.getBoundingClientRect().right));
        for (const el of document.querySelectorAll(".R")) el.style.left = Math.round(end + ${data.gap}) + "px";
      })();
    </script>
  </body></html>`;
}

/**
 * Tek satırlık değerler (sütun sınırı denetimi): her satır ayrı, aynı yazı tipi ve sol kenarla. Kısa
 * satırlar ("NOVA KIRAN", "Deniz Aksoy") uzun satırların başıyla aynı glif konumlarındadır: testte
 * sayfa geçişinin düşürdüğü kuyruğun konumunu ölçmek için kullanılır.
 */
function renderSpanBoundLines(data) {
  const rows = data.rows
    .map((text, idx) => `<div class="row" style="top:${220 + idx * 150}px">${escapeHtml(text)}</div>`)
    .join("\n");
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: #1F1D1D; color: #F2958D; position: relative; }
    .row { position: absolute; left: 80px; font-size: 56px; font-weight: 700; white-space: nowrap; }
  </style></head>
  <body>
    ${rows}
  </body></html>`;
}

/**
 * İki sütunlu özet ızgarası, büyük satırlar (64 px): sol sütunun en uzun satırı (`tail`) sağ sütunun
 * sıra rakamından `gap` px önce biter. Testte sayfa geçişi bu satırın kuyruğunu düşürmüş ve sağ
 * sütunun bir satır kutusu bir kırıntıyla sola taşmış gibi değiştirilir; tahmini sütun kenarı kuyruğun
 * önündeki boşluğa düşer.
 */
function renderTailGrid(data) {
  const left = data.topArtists
    .map((name, idx) => `<div class="row L" style="top:${1080 + idx * 96}px"><span class="rank">${idx + 1}</span>${escapeHtml(name)}</div>`)
    .join("\n");
  const right = data.topTracks
    .map((track, idx) => `<div class="row R" style="top:${1080 + idx * 96}px"><span class="rank">${idx + 1}</span>${escapeHtml(track.title)}</div>`)
    .join("\n");
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: #1F1D1D; color: #F2958D; position: relative; }
    .h { position: absolute; font-size: 32px; font-weight: 400; white-space: nowrap; }
    .row { position: absolute; left: 60px; font-size: 64px; font-weight: 700; white-space: nowrap; }
    .rank { display: inline-block; width: 62px; }
    .big { position: absolute; font-size: 76px; font-weight: 800; letter-spacing: -2px; }
    .cover { position: absolute; left: 162px; top: 105px; width: 756px; height: 756px; background: #777777; }
    footer { position: absolute; bottom: 50px; right: 66px; font-size: 40px; font-weight: 700; }
  </style></head>
  <body>
    <div class="cover"></div>
    <div class="h" style="left:60px;top:1010px">${escapeHtml(data.headings[0])}</div>
    ${left}
    <div class="h R" style="top:1010px">${escapeHtml(data.headings[1])}</div>
    ${right}
    <div class="h" style="left:60px;top:1600px">${escapeHtml(data.headings[2])}</div>
    <div class="big" style="left:60px;top:1650px">${escapeHtml(data.minutesText)}</div>
    <div class="h R" style="top:1600px">${escapeHtml(data.headings[3])}</div>
    <div class="big R" style="top:1650px">${escapeHtml(data.topGenre)}</div>
    <footer>SPOTIFY.COM/WRAPPED</footer>
    <script>
      (() => {
        const end = Math.max(...[...document.querySelectorAll(".L")].map((el) => el.getBoundingClientRect().right));
        for (const el of document.querySelectorAll(".R")) el.style.left = Math.round(end + ${data.gap}) + "px";
      })();
    </script>
  </body></html>`;
}

/**
 * Kırpma açıklığı satırları (64 px, kalın, Helvetica): her satır ayrı. Testte sayfa geçişinin bir
 * kelimeyi düşürdüğü (kutu yalnız kalan kelimeleri kapsar) ya da sondaki tek başına rakamın sağında
 * bir kelime bulunan satırlar canlı motorlarla okunur. Kelime kutuları `data-k` öğelerinin CSS
 * kutularıdır (`*.layout.json`); test mürekkebi bu kutulara göre sınıflar.
 */
function renderSpanCropLines(data) {
  const rows = data.rows
    .map((row, r) => {
      const words = row.words
        .map((word, w) => {
          const margin = row.margins ? `margin-left:${row.margins[w]}px` : "";
          const sep = row.margins || w === 0 ? "" : " ";
          return `${sep}<span data-k="r${r}w${w}" style="${margin}">${escapeHtml(word)}</span>`;
        })
        .join("");
      return `<div class="row" data-k="r${r}" style="top:${24 + r * 98}px">${words}</div>`;
    })
    .join("\n");
  return `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { background: #1F1D1D; color: #F2958D; position: relative; font-family: Helvetica, Arial, sans-serif; }
    .row { position: absolute; left: 60px; font-size: 64px; font-weight: 700; white-space: nowrap; line-height: 1.2; }
  </style></head>
  <body>
    ${rows}
  </body></html>`;
}

/**
 * Kanıt glifi sahteciliği ızgaraları (64 px, Helvetica; sıra rakamlarının mürekkebi sola hizalı): her
 * ızgarada dört satırlık iki sütun (1. satır kuyruksuz). Sol sütunun adları sağa hizalıdır, böylece
 * 2–4. satırların kuyruğu ("l", "I", ".", "i", "!", "|") aynı x'te biter; sağ sütunun sıra rakamı bu ucun `gap` CSS px sağındadır. Ardından tek sütunlu sanatçı listesi
 * (satır 2 "A Dune Pier": sıra kutusu testte "2A"yı kapsayacak) ve dakika + tür satırı (tür kelimesinin
 * ilk sembol kutusu testte dakikanın son rakamını kapsayacak).
 */
function renderBoundSpoofGrids(data) {
  let top = 20;
  const parts = [];
  data.grids.forEach((grid, g) => {
    // 1. satır kuyruksuz; kuyruklu satırlar 2–4. sıradadır
    ["", ...grid.tails].forEach((tail, i) => {
      const y = top + i * 84;
      const tailSpan = tail.length > 0 ? `<span data-k="g${g}r${i}tail">${escapeHtml(tail)}</span>` : "";
      parts.push(
        `<div class="row L" style="top:${y}px;font-weight:${grid.weight}"><span class="rank" data-k="g${g}r${i}rank">${i + 1}</span><span class="name"><span data-k="g${g}r${i}w0">PORTA</span> <span data-k="g${g}r${i}w1">VELIN</span>${tailSpan}</span></div>`,
        `<div class="row R" data-gap="${grid.gap}" style="top:${y}px;font-weight:${grid.weight}"><span class="rank" data-k="g${g}r${i}rrank">${i + 1}</span><span data-k="g${g}r${i}rname">${escapeHtml(grid.right[i])}</span></div>`,
      );
    });
    top += (grid.tails.length + 1) * 84 + 40;
  });
  const listTop = top + 20;
  data.rankList.forEach((name, i) => {
    const words = name
      .split(" ")
      .map((word, w) => `${w === 0 ? "" : " "}<span data-k="l${i}w${w}">${escapeHtml(word)}</span>`)
      .join("");
    parts.push(
      `<div class="row" style="top:${listTop + i * 90}px;left:60px;font-weight:700"><span class="rank" data-k="l${i}rank">${i + 1}</span>${words}</div>`,
    );
  });
  const mgTop = listTop + data.rankList.length * 90 + 40;
  parts.push(
    `<div class="big" style="top:${mgTop}px;left:60px"><span data-k="minutes">${escapeHtml(data.minutesGenre.minutes)}</span></div>`,
    `<div class="big G" data-gap="${data.minutesGenre.gap}" style="top:${mgTop}px">${data.minutesGenre.genre
      .split(" ")
      .map((word, w) => `${w === 0 ? "" : " "}<span data-k="genre${w}">${escapeHtml(word)}</span>`)
      .join("")}</div>`,
  );
  const height = mgTop + 130;
  return {
    height,
    html: `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { height: ${height}px; background: #1F1D1D; color: #F2958D; position: relative; font-family: Helvetica, Arial, sans-serif; }
    .row { position: absolute; font-size: 64px; white-space: nowrap; line-height: 1.2; }
    .L { left: 60px; }
    .rank { display: inline-block; width: 62px; }
    .name { display: inline-block; width: 560px; text-align: right; }
    .big { position: absolute; font-size: 76px; font-weight: 800; letter-spacing: -2px; white-space: nowrap; }
  </style></head>
  <body>
    ${parts.join("\n")}
    <script>
      (() => {
        // Spotify sıra rakamlarının mürekkebini sola hizalar (gerçek derlemde ölçüldü); Helvetica'nın "1"i
        // sağa kaymış çizilir. Rakamın sol mürekkep boşluğu girintiyle kapatılır
        const ctx = document.createElement("canvas").getContext("2d");
        for (const el of document.querySelectorAll(".rank")) {
          const cs = getComputedStyle(el);
          ctx.font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
          el.style.textIndent = Math.round(ctx.measureText(el.textContent).actualBoundingBoxLeft) + "px";
        }
        for (const el of document.querySelectorAll(".R")) {
          const left = el.previousElementSibling.querySelector(".name").getBoundingClientRect().right;
          el.style.left = Math.round(left + Number(el.dataset.gap)) + "px";
        }
        const minutes = document.querySelector('[data-k="minutes"]').getBoundingClientRect().right;
        const genre = document.querySelector(".G");
        genre.style.left = Math.round(minutes + Number(genre.dataset.gap)) + "px";
      })();
    </script>
  </body></html>`,
  };
}

/**
 * Satırdan uzun mürekkep satırları (uydurma dizgeler, birkaç yazı tipi): parantez, köşeli parantez, eğik
 * çizgi, "$", "{}" içeren satırlar ve bir şarkı listesi girişi (başlık + sanatçı). Testte sayfa geçişi
 * yalnız kalan kelimeleri kapsar; kalan kelimeler yalnız x-yüksekliğindeki harflerden oluşabilir ("mor"),
 * o zaman satır kutusu x-yüksekliği boyundadır. Her satır ayrı; satır arası yazı boyunun 1,7 katı.
 */
function renderTallInkLines(data) {
  let top = 20;
  const parts = [];
  const words = (list, prefix) =>
    list.map((word, w) => `${w === 0 ? "" : " "}<span data-k="${prefix}w${w}">${escapeHtml(word)}</span>`).join("");
  data.rows.forEach((row, r) => {
    parts.push(
      `<div class="row" style="top:${top}px;font-family:'${row.font}';font-size:${row.size}px">${words(row.words, `r${r}`)}</div>`,
    );
    top += Math.round(row.size * 1.7);
  });
  data.pairs.forEach((pair, p) => {
    parts.push(
      `<div class="row" style="top:${top}px;font-family:'${pair.font}';font-size:${pair.size}px">${words(pair.title, `p${p}t`)}</div>`,
      `<div class="row artist" style="top:${top + Math.round(pair.size * 1.3)}px;font-family:'${pair.font}';font-size:${Math.round(pair.size * 0.75)}px">${words(pair.artist, `p${p}a`)}</div>`,
    );
    top += Math.round(pair.size * 3);
  });
  const height = top + 20;
  return {
    height,
    html: `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { height: ${height}px; background: #1F1D1D; color: #F2958D; position: relative; }
    .row { position: absolute; left: 60px; font-weight: 700; white-space: nowrap; line-height: 1.2; }
    .artist { font-weight: 400; color: #D9CFCB; }
  </style></head>
  <body>
    ${parts.join("\n")}
  </body></html>`,
  };
}

/**
 * Dakika + tür satırları (76 px, Helvetica 700): her satır kendi kartı gibi okunur; tür, dakikanın
 * `gap` CSS px sağında başlar. Testte sayfa geçişi dakikanın son rakamını düşürür ve tür kelimesinin ilk
 * sembol kutusu tam o rakamın üstüne kayar (kutu yalnız rakamı kapsar: tek glif kümesi).
 */
function renderMinutesGenreSpoof(data) {
  const parts = data.rows.map(
    (row, i) =>
      `<div class="big" style="top:${20 + i * 130}px;left:60px"><span data-k="m${i}">${escapeHtml(row.minutes)}</span></div>` +
      `<div class="big G" data-i="${i}" data-gap="${row.gap}" style="top:${20 + i * 130}px">${row.genre
        .split(" ")
        .map((word, w) => `${w === 0 ? "" : " "}<span data-k="g${i}w${w}">${escapeHtml(word)}</span>`)
        .join("")}</div>`,
  );
  const height = 40 + data.rows.length * 130;
  return {
    height,
    html: `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { height: ${height}px; background: #1F1D1D; color: #F2958D; position: relative; font-family: Helvetica, Arial, sans-serif; }
    .big { position: absolute; font-size: 76px; font-weight: 700; white-space: nowrap; line-height: 1.2; }
  </style></head>
  <body>
    ${parts.join("\n")}
    <script>
      for (const genre of document.querySelectorAll(".G")) {
        const minutes = document.querySelector('[data-k="m' + genre.dataset.i + '"]').getBoundingClientRect().right;
        genre.style.left = Math.round(minutes + Number(genre.dataset.gap)) + "px";
      }
    </script>
  </body></html>`,
  };
}

/**
 * İnceleme bulgularının (J/X kuralları) CI yeniden üreticileri: yerel yoklama ailelerinin (P1–P7) kartlarını
 * birebir çizen kesitler alt alta. `list`: sanatçı listesi kartı satırları (sıra + ad, flex, satır yüksekliği
 * `lh`, aralık `gap`, harf aralığı `ls` em); `drop`: düşmüş kelime satırları (adım `pitch` × boy). Kesitler
 * arasında 3 × boy boşluk vardır: satır yoklaması (±2,4 satır yüksekliği) komşu kesiti görmez. Kelime
 * anahtarı `b{kesit}r{satır}w{kelime}`.
 */
function renderReviewLines(data) {
  let top = 0;
  const parts = [];
  const words = (text, prefix) =>
    text
      .split(" ")
      .map((word, w) => `${w === 0 ? "" : " "}<span data-k="${prefix}w${w}">${escapeHtml(word)}</span>`)
      .join("");
  data.blocks.forEach((block, b) => {
    const pad = block.size * 3;
    if (block.kind === "list") {
      const rowH = block.size * block.lh;
      const height = Math.round(pad * 2 + block.rows.length * rowH + (block.rows.length - 1) * block.gap);
      const rows = block.rows
        .map(
          (name, r) =>
            `<div class="lrow" style="line-height:${block.lh}"><span class="rank" style="width:${Math.round(block.size * 1.4)}px">${r + 1}</span><span class="name" style="letter-spacing:${block.ls}em">${words(name, `b${b}r${r}`)}</span></div>`,
        )
        .join("");
      parts.push(
        `<div class="block list" style="top:${top}px;height:${height}px"><div class="items" style="top:${pad}px;gap:${block.gap}px;font-family:'${block.font}';font-size:${block.size}px">${rows}</div></div>`,
      );
      top += height;
    } else {
      const step = Math.round(block.size * block.pitch);
      const height = Math.round(pad * 2 + block.rows.length * step + block.size * 1.2);
      const rows = block.rows
        .map(
          (text, r) =>
            `<div class="drow" style="top:${pad + r * step}px;font-family:'${block.font}';font-size:${block.size}px">${words(text, `b${b}r${r}`)}</div>`,
        )
        .join("");
      parts.push(`<div class="block drop" style="top:${top}px;height:${height}px">${rows}</div>`);
      top += height;
    }
  });
  return {
    height: top,
    html: `<!doctype html>
  <html><head><meta charset="utf-8"><style>
    ${BASE_STYLE}
    body { height: ${top}px; position: relative; }
    .block { position: absolute; left: 0; width: 1080px; }
    .list { background: #17241E; color: #FFFFFF; }
    .items { position: absolute; left: 92px; display: flex; flex-direction: column; }
    .lrow { display: flex; align-items: baseline; }
    .rank { font-weight: 800; color: #1ED760; flex: none; }
    .name { font-weight: 700; white-space: nowrap; }
    .drop { background: #1F1D1D; color: #F2958D; }
    .drow { position: absolute; left: 60px; white-space: nowrap; line-height: 1.2; font-weight: 700; }
  </style></head>
  <body>
    ${parts.join("\n")}
  </body></html>`,
  };
}

const boundSpoof = renderBoundSpoofGrids(EXPECTED.boundSpoof);
const tallInk = renderTallInkLines(EXPECTED.tallInkLines);
// Uzlaşılan okumanın piksel denetimi satırları aynı çizimle (yalnız satırlar, şarkı girişi yok)
const agreedPixel = renderTallInkLines(EXPECTED.agreedPixelLines);
const minutesGenreSpoof = renderMinutesGenreSpoof(EXPECTED.minutesGenreSpoof);
const reviewLines = renderReviewLines(EXPECTED.reviewLines);

const FIXTURES = [
  { file: EXPECTED.trTopArtists.file, html: renderTrTopArtists() },
  { file: EXPECTED.trTopSongs.file, html: renderTrTopSongs() },
  { file: EXPECTED.trMinutesGenre.file, html: renderTrMinutesGenre() },
  { file: EXPECTED.enSummary.file, html: renderEnSummary() },
  { file: EXPECTED.enColorfulMinutes.file, html: renderEnColorfulMinutes() },
  { file: EXPECTED.notWrapped.file, html: renderNotWrapped() },
  { file: EXPECTED.en2026TopSongs.file, html: render2026TopSongs() },
  { file: EXPECTED.en2026TopArtists.file, html: render2026TopArtists() },
  { file: EXPECTED.enBigBoldMinutes.file, html: renderBigBoldMinutes() },
  { file: EXPECTED.enPanelTopArtists.file, html: renderPanelTopArtists() },
  { file: EXPECTED.trSingleArtist.file, html: renderTrSingleArtist() },
  { file: EXPECTED.trSingleSong.file, html: renderTrSingleSong() },
  { file: EXPECTED.trTopAlbums.file, html: renderTrTopAlbums() },
  { file: EXPECTED.trForArtists.file, html: renderTrForArtists() },
  { file: EXPECTED.trInappSummary.file, html: renderTrInappSummary() },
  ...EXPECTED.summaryGrids.map((grid) => ({ file: grid.file, html: renderSummaryGrid(grid) })),
  { file: EXPECTED.spanBoundLines.file, html: renderSpanBoundLines(EXPECTED.spanBoundLines) },
  ...EXPECTED.tailGrids.map((grid) => ({ file: grid.file, html: renderTailGrid(grid) })),
  {
    file: EXPECTED.spanCropLines.file,
    html: renderSpanCropLines(EXPECTED.spanCropLines),
    layout: EXPECTED.spanCropLines.layout,
  },
  {
    file: EXPECTED.boundSpoof.file,
    html: boundSpoof.html,
    height: boundSpoof.height,
    layout: EXPECTED.boundSpoof.layout,
  },
  {
    file: EXPECTED.tallInkLines.file,
    html: tallInk.html,
    height: tallInk.height,
    layout: EXPECTED.tallInkLines.layout,
    palette: true,
  },
  {
    file: EXPECTED.agreedPixelLines.file,
    html: agreedPixel.html,
    height: agreedPixel.height,
    layout: EXPECTED.agreedPixelLines.layout,
    palette: true,
  },
  {
    file: EXPECTED.minutesGenreSpoof.file,
    html: minutesGenreSpoof.html,
    height: minutesGenreSpoof.height,
    layout: EXPECTED.minutesGenreSpoof.layout,
    palette: true,
  },
  {
    file: EXPECTED.reviewLines.file,
    html: reviewLines.html,
    height: reviewLines.height,
    layout: EXPECTED.reviewLines.layout,
  },
];

// İsteğe bağlı dosya adı argümanları yalnız o fikstürleri yeniden üretir:
// node tests/fixtures/ocr/generate-fixtures.mjs en-2026-top-songs.png
const ONLY = new Set(process.argv.slice(2));

async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    for (const fixture of FIXTURES) {
      if (ONLY.size > 0 && !ONLY.has(fixture.file)) continue;
      await page.setViewportSize({ width: 1080, height: fixture.height ?? 1920 });
      await page.setContent(fixture.html, { waitUntil: "load" });
      const outPath = join(FIXTURE_DIR, fixture.file);
      await page.screenshot({ path: outPath, type: "png" });
      if (fixture.layout) {
        // Kayıpsız yeniden sıkıştırma (pikseller aynı kalır; depo boyutu yarıya iner)
        const { default: sharp } = await import("sharp");
        // Yeni fikstürler 16 renkli paletle yazılır (iki renkli metin; depo boyutu küçük kalır)
        const packed = await sharp(readFileSync(outPath))
          .removeAlpha()
          .png(
            fixture.palette
              ? { palette: true, colors: 16, dither: 0, compressionLevel: 9, effort: 10 }
              : { compressionLevel: 9, effort: 10, adaptiveFiltering: true },
          )
          .toBuffer();
        writeFileSync(outPath, packed);
        // `data-k` öğelerinin CSS kutuları (tam sayıya yuvarlanmış): test mürekkebi bunlarla sınıflar
        const rects = await page.evaluate(() =>
          Object.fromEntries(
            [...document.querySelectorAll("[data-k]")].map((el) => {
              const r = el.getBoundingClientRect();
              return [el.dataset.k, [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]];
            }),
          ),
        );
        writeFileSync(join(FIXTURE_DIR, fixture.layout), `${JSON.stringify(rects)}\n`);
      }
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
