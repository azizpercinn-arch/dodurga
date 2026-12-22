// Service worker şablonu. Derleme sırasında (vite.config.js → swEklentisi) SURUM ve DOSYALAR doldurulup dist/sw.js yazılır.
//
// 1) Uygulama dosyaları ve harita verisi (DOSYALAR): kurulumda tamamı cihaza indirilir; sonraki açılışlarda
//    ağa gidilmeden buradan sunulur (internet yavaşken ya da yokken de açılır).
// 2) Yeni sürüm: sw.js değişince tarayıcı yenisini arka planda kurar, eskisinin yerine geçirir; sayfa bunu
//    görüp "Yeni sürüm yüklendi" notunu gösterir (src/uygulama.js).
//    Anlatım sesleri (ses/) bu listeye girmez ve buradan sunulmaz.
// 3) Uydu ve arazi karoları: yalnızca kullanıcının BAKTIĞI karolar, o cihazda, geçici olarak saklanır
//    (MapTiler Cloud şartları, "End-user Device Caching"). Toplu / önceden indirme YAPILMAZ.
const SURUM = "09c88e354deb";
const DOSYALAR = ["./assets/index-DM7KgZVV.css","./assets/index-DqS9ePab.js","./assets/maplibre-gl-worker-B9FtPRkf.mjs","./assets/red-hat-display-latin-ext-wght-normal-Do32GAgg.woff2","./assets/red-hat-display-latin-wght-normal-BX-N26TK.woff2","./assets/red-hat-text-latin-ext-wght-normal-BYbCslLJ.woff2","./assets/red-hat-text-latin-wght-normal-ZHr5wXre.woff2","./assets/yukleyici-D0ChwtNv.js","./fontlar/Open Sans Semibold/0-255.pbf","./fontlar/Open Sans Semibold/256-511.pbf","./fontlar/Open Sans Semibold/8192-8447.pbf","./index.html","./logo.png","./manifest.webmanifest","./og.jpg","./p/29787-5.html","./p/29956-4.html","./simge-180.png","./simge-192.png","./simge-512.png","./simge-maskeli-512.png","./veri/harita.json","./veri/sahne.bin","./veri/zemin.geojson"];
const UYGULAMA = `dodurga-uygulama-${SURUM}`;
const KARO = 'dodurga-karo-1';
const KARO_SUNUCULARI = ['api.maptiler.com', 'tiles.maps.eox.at', 's3.amazonaws.com'];
const KARO_TAZE_MS = 8 * 3600 * 1000;          // MapTiler'ın kendi önbellek süresi: bu kadar eskiyse ağdan yenilenir
const KARO_OMUR_MS = 30 * 24 * 3600 * 1000;    // bu kadar eskiyse silinir
const KARO_EN_COK = 4000;

self.addEventListener('install', (olay) => {
  olay.waitUntil((async () => {
    const depo = await caches.open(UYGULAMA);
    await depo.addAll(DOSYALAR.map((d) => new Request(d, { cache: 'reload' })));   // tarayıcı önbelleğini atla: sürümler karışmasın
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (olay) => {
  olay.waitUntil((async () => {
    for (const ad of await caches.keys()) {
      if (ad.startsWith('dodurga-uygulama-') && ad !== UYGULAMA) await caches.delete(ad);
    }
    await self.clients.claim();
    karolariBudama();
  })());
});

self.addEventListener('message', (olay) => {
  if (olay.data === 'surum') olay.source.postMessage({ tip: 'surum', surum: SURUM });
});

/** Eski ve fazla karoları sil. */
async function karolariBudama() {
  try {
    const depo = await caches.open(KARO);
    const anahtarlar = await depo.keys();
    const simdi = Date.now();
    const kalan = [];
    for (const istek of anahtarlar) {
      const yanit = await depo.match(istek);
      const t = Number(yanit && yanit.headers.get('x-saklandi')) || 0;
      if (simdi - t > KARO_OMUR_MS) await depo.delete(istek); else kalan.push([t, istek]);
    }
    if (kalan.length > KARO_EN_COK) {
      kalan.sort((a, b) => a[0] - b[0]);
      for (const [, istek] of kalan.slice(0, kalan.length - KARO_EN_COK)) await depo.delete(istek);
    }
  } catch (e) { /* önbellek temizliği kritik değil */ }
}

/** Yanıtı, saklandığı anı taşıyan bir başlıkla karo deposuna yaz. */
async function karoSakla(istek, yanit) {
  if (!yanit || !yanit.ok || yanit.type === 'opaque') return;
  const govde = await yanit.blob();
  const basliklar = new Headers(yanit.headers);
  basliklar.set('x-saklandi', String(Date.now()));
  const depo = await caches.open(KARO);
  await depo.put(istek, new Response(govde, { status: 200, headers: basliklar }));
}

async function karoYaniti(olay) {
  const istek = olay.request;
  const depo = await caches.open(KARO);
  const sakli = await depo.match(istek, { ignoreVary: true });
  const bilgiDosyasi = istek.url.includes('tiles.json');
  if (sakli && !bilgiDosyasi) {
    const yas = Date.now() - (Number(sakli.headers.get('x-saklandi')) || 0);
    if (yas > KARO_TAZE_MS) {                                  // eskidi: bunu göster, arka planda yenile
      olay.waitUntil(fetch(istek).then((y) => karoSakla(istek, y.clone())).catch(() => {}));
    }
    return sakli;
  }
  try {                                                         // saklı değil (ya da tiles.json): önce ağ
    const yanit = await fetch(istek);
    olay.waitUntil(karoSakla(istek, yanit.clone()).catch(() => {}));
    return yanit;
  } catch (hata) {
    if (sakli) return sakli;                                    // çevrimdışı: saklı tiles.json
    throw hata;
  }
}

async function uygulamaYaniti(olay) {
  const istek = olay.request;
  const depo = await caches.open(UYGULAMA);
  // sürümlü adresler (?v=...) ve paylaşım linkleri (?g=...&proje=...) aynı dosyaya düşer. ignoreVary: sunucu
  // 'Vary: Origin' gönderirse <script crossorigin> istekleri saklı kopyayla eşleşmez; dosya adına göre eşleştirilir.
  const ESLE = { ignoreSearch: true, ignoreVary: true };
  let sakli = await depo.match(istek, ESLE);
  if (!sakli && istek.mode === 'navigate') {
    const yol = new URL(istek.url).pathname;
    if (!/\/p\/[^/]+\.html$/.test(yol)) sakli = await depo.match('./index.html', ESLE);
  }
  if (sakli) return sakli;
  return fetch(istek);
}

self.addEventListener('fetch', (olay) => {
  const istek = olay.request;
  if (istek.method !== 'GET') return;
  const adres = new URL(istek.url);
  if (adres.origin === self.location.origin) {
    const kapsam = new URL(self.registration.scope).pathname;
    if (!adres.pathname.startsWith(kapsam)) return;
    // anlatım sesleri: service worker karışmaz (Safari aralık isteği / 206); tarayıcı doğrudan ağdan alır
    if (adres.pathname.startsWith(`${kapsam}ses/`)) return;
    olay.respondWith(uygulamaYaniti(olay));
  } else if (KARO_SUNUCULARI.includes(adres.hostname)) {
    olay.respondWith(karoYaniti(olay));
  }
});
