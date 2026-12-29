'use strict';
// Guarda o app no aparelho, para abrir sem internet. A lista vem de dados/monta_site.mjs: caminho, resumo do conteúdo e tamanho.
// Versão nova baixa só o que mudou e entra na próxima vez que o app for aberto do zero.
const ARQUIVOS = {"assets/AssetManifest.bin":["c5a96e4d02b89af4",5916],"assets/AssetManifest.bin.json":["74721c4767907b7a",7890],"assets/FontManifest.json":["c921c6b0f86f8ee5",803],"assets/NOTICES":["f8b6c103de50e973",1371674],"assets/assets/fontes/Atkinson-400.ttf":["2d2b42313d287ec1",48216],"assets/assets/fontes/Atkinson-500.ttf":["8ad22dc3bb356296",48172],"assets/assets/fontes/Atkinson-600.ttf":["735ba9e5f4c675a7",48092],"assets/assets/fontes/Atkinson-700.ttf":["bb5dc05f1b9fb324",48136],"assets/assets/fontes/Atkinson-800.ttf":["f1a131e81ee5b45f",48168],"assets/assets/fontes/Besley-500.ttf":["6ba6f1e78d66369a",60496],"assets/assets/fontes/Besley-600.ttf":["49382ff18d824e27",60496],"assets/assets/fontes/Besley-700.ttf":["b28398ded1256d3e",60500],"assets/assets/fontes/Simbolos-400.ttf":["0e735e5528f1f223",5208],"assets/assets/fontes/Simbolos-700.ttf":["19b4def6da362a6c",5224],"assets/assets/licencas/Atkinson_OFL.txt":["aca6a428580965d2",4431],"assets/assets/licencas/Besley_OFL.txt":["e8d81ba3b06080b7",4393],"assets/assets/licencas/NotoSans_OFL.txt":["cee9892f9f0cc8fe",4396],"assets/fonts/MaterialIcons-Regular.otf":["d9bad7f2677571a9",7736],"assets/shaders/ink_sparkle.frag":["2dca5ab93d4ec29e",8890],"assets/shaders/stretch_effect.frag":["ab412f07a5b9b50b",6737],"canvaskit/canvaskit.js":["7361b744487f9826",86859],"canvaskit/canvaskit.wasm":["6bdfaa51c76845c0",7229467],"flutter_bootstrap.js":["32e141fed2599848",9806],"icones/coracao_cheio.png":["f2d831f5ec8fa58a",22814],"icones/coracao_cheio_noite.png":["e13c368296887e8f",21273],"icones/coracao_vazio.png":["498bb0d3f7eed6c8",24685],"icones/coracao_vazio_noite.png":["eaba8d26ef004d65",23848],"icones/icone_180.png":["86de4c4b8a00bb58",7627],"icones/icone_192.png":["b8d9bb17dad8f673",8064],"icones/icone_512.png":["2edd853409b441c7",22455],"index.html":["79c371f27e9fbfb4",7155],"lacre.bin":["97cff2f49b0af222",48],"main.dart.js":["5d9d3aadab8406e5",3288188],"manifest.json":["3bfce1c7f765bbb7",500],"questoes.bin":["70b53d95e28f7b26",4487647],"site.js":["2b8ecf0ffc4ac5b6",11184]};
const CAIXA = 'tecm', raiz = self.registration.scope;
const onde = (c) => `${raiz}${c}?${ARQUIVOS[c][0]}`;

async function baixa(c, conta) {
  const r = await fetch(onde(c), { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${c}: ${r.status}`);
  const partes = [], leitor = r.body.getReader();
  for (let p; !(p = await leitor.read()).done;) {
    partes.push(p.value);
    conta(p.value.length);
  }
  const corpo = await new Blob(partes).arrayBuffer();
  // Logo depois de uma publicação, o GitHub pode entregar o arquivo de antes: não guarda, e tenta na próxima abertura.
  const resumo = [...new Uint8Array(await crypto.subtle.digest('SHA-256', corpo))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (!resumo.startsWith(ARQUIVOS[c][0])) throw new Error(`${c}: conteúdo de outra versão`);
  return new Response(corpo, { headers: { 'Content-Type': r.headers.get('Content-Type') ?? 'application/octet-stream' } });
}

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const caixa = await caches.open(CAIXA), faltam = [];
  for (const c of Object.keys(ARQUIVOS)) if (!await caixa.match(onde(c))) faltam.push(c);
  const total = faltam.reduce((s, c) => s + ARQUIVOS[c][1], 0) || 1;
  let feito = 0, dito = -1;
  const conta = (n) => {
    feito += n;
    const x = Math.min(feito / total, 1), cem = Math.floor(x * 100);
    if (cem === dito) return;
    dito = cem;
    self.clients.matchAll({ includeUncontrolled: true }).then((l) => l.forEach((j) => j.postMessage({ baixado: x })));
  };
  await Promise.all(faltam.map(async (c) => caixa.put(onde(c), await baixa(c, conta))));
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const caixa = await caches.open(CAIXA), valem = new Set(Object.keys(ARQUIVOS).map(onde));
  for (const p of await caixa.keys()) if (p.url.startsWith(raiz) && !valem.has(p.url)) await caixa.delete(p);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.href.startsWith(raiz)) {
    const c = e.request.mode === 'navigate' ? 'index.html' : decodeURIComponent(u.href.slice(raiz.length).split(/[?#]/)[0]);
    if (Object.hasOwn(ARQUIVOS, c)) e.respondWith(caches.open(CAIXA).then((x) => x.match(onde(c))).then((r) => r ?? fetch(e.request)));
  } else if (u.host === 'fonts.gstatic.com') {
    // Só quando ela escreve um emoji ou uma letra que as fontes do app não têm. Depois da primeira vez, vale sem internet.
    e.respondWith(caches.open(CAIXA).then(async (x) => {
      const r = await x.match(e.request);
      if (r) return r;
      const n = await fetch(e.request);
      if (n.ok) x.put(e.request, n.clone());
      return n;
    }));
  }
});
