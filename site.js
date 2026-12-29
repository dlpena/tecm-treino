'use strict';
// O TECM Treino no navegador: a senha, as questões trancadas, o histórico no aparelho e a abertura do app.
// O Dart chama as funções de "tecm" por lib/site/navegador_web.dart.
globalThis.tecm = (() => {
  const CHAVE = 'tecm.chave', VOLTAS = 600000, $ = (id) => document.getElementById(id);

  // ---------- histórico e cópias: IndexedDB, que fica no aparelho

  let conexao;
  const conecta = () => conexao ??= new Promise((ok, ruim) => {
    const r = indexedDB.open('tecm', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('evento', { autoIncrement: true });
      r.result.createObjectStore('doc');
      r.result.createObjectStore('copia');
    };
    r.onsuccess = () => {
      r.result.onclose = () => { conexao = undefined; };
      r.result.onversionchange = () => { r.result.close(); conexao = undefined; };
      ok(r.result);
    };
    r.onerror = () => ruim(r.error);
  });

  // Uma transação: grava tudo ou nada. O Safari às vezes derruba a conexão com o app em segundo plano; aí reabre e tenta mais uma vez.
  async function usa(lojas, modo, faz, vezes = 2) {
    try {
      const db = await conecta();
      return await new Promise((ok, ruim) => {
        const t = db.transaction(lojas, modo);
        let pedidos = [];
        t.oncomplete = () => ok(pedidos.map((p) => p.result));
        t.onabort = () => ruim(t.error ?? new Error('O navegador interrompeu a gravação.'));
        try {
          pedidos = faz(...lojas.map((l) => t.objectStore(l))) ?? [];
        } catch (e) {
          ruim(e);
          t.abort();
        }
      });
    } catch (e) {
      conexao?.then((db) => db.close(), () => {});
      conexao = undefined;
      if (vezes > 1) return usa(lojas, modo, faz, vezes - 1);
      throw e;
    }
  }

  async function le() {
    const [eventos, chaves, valores] = await usa(['evento', 'doc'], 'readonly', (e, d) => [e.getAll(), d.getAllKeys(), d.getAll()]);
    return JSON.stringify([eventos.flat(), Object.fromEntries(chaves.map((c, i) => [c, valores[i]]))]);
  }

  // Cada gravação é um registro só, com a lista dos eventos dela: restaurar meses de estudo leva o mesmo que uma resposta.
  const grava = (eventos, docs, troca) => usa(['evento', 'doc'], 'readwrite', (e, d) => {
    if (troca) [e, d].forEach((l) => l.clear());
    const lista = JSON.parse(eventos);
    if (lista.length) e.add(lista);
    for (const [c, v] of Object.entries(JSON.parse(docs))) v === null ? d.delete(c) : d.put(v, c);
  });

  // O histórico não abriu: guarda o que há nele e deixa o lugar vazio.
  async function separa() {
    const tudo = await le().catch((e) => String(e));
    await usa(['evento', 'doc', 'copia'], 'readwrite', (e, d, c) => {
      c.put(tudo, 'com-defeito');
      [e, d].forEach((l) => l.clear());
    });
  }

  async function copias() {
    const [nomes, textos] = await usa(['copia'], 'readonly', (c) => [c.getAllKeys(), c.getAll()]);
    return JSON.stringify(nomes.map((n, i) => [n, textos[i].slice(0, 200)]).filter(([n]) => n.endsWith('.json')));
  }
  const leCopia = async (nome) => (await usa(['copia'], 'readonly', (c) => [c.get(nome)]))[0];
  const poeCopia = (nome, texto) => usa(['copia'], 'readwrite', (c) => { c.put(texto, nome); });
  const tiraCopia = (nome) => usa(['copia'], 'readwrite', (c) => { c.delete(nome); });

  // Abre a folha de compartilhar com o arquivo; onde ela não existe, baixa. false = a pessoa desistiu.
  async function exporta(nome, texto) {
    const f = new File([texto], nome, { type: 'application/json' });
    if (navigator.canShare?.({ files: [f] })) {
      try {
        await navigator.share({ files: [f] });
        return true;
      } catch (e) {
        if (e.name === 'AbortError') return false;
      }
    }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(f), download: nome });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return true;
  }

  // ---------- tela acesa durante a leitura

  let querLuz = false, luz;
  async function acesa(sim) {
    querLuz = sim;
    if (!sim) {
      luz?.release().catch(() => {});
      luz = undefined;
      return;
    }
    try {
      const nova = await navigator.wakeLock?.request('screen');
      querLuz && !luz ? luz = nova : nova?.release();
    } catch { /* sem isso, a tela segue o tempo do aparelho */ }
  }
  // O navegador apaga o pedido quando o app sai da frente.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !querLuz) return;
    luz = undefined;
    acesa(true);
  });

  // ---------- senha e questões trancadas (montadas por dados/monta_site.mjs)

  async function busca(arquivo) {
    const r = await fetch(arquivo);
    if (!r.ok) throw new Error(`${arquivo}: ${r.status}`);
    return r.arrayBuffer();
  }

  // Os 12 primeiros bytes são o número usado uma vez só; o resto está trancado.
  async function destranca(chave, caixa) {
    const k = await crypto.subtle.importKey('raw', chave, 'AES-GCM', false, ['decrypt']);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: caixa.slice(0, 12) }, k, caixa.slice(12));
  }

  const serve = (chave, lacre) => destranca(chave, lacre.slice(16)).then(() => true, () => false);

  // Maiúscula, acento, espaço e hífen não contam.
  async function chaveDa(senha, lacre) {
    const limpa = senha.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!limpa) return null;
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(limpa), 'PBKDF2', false, ['deriveBits']);
    const chave = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: lacre.slice(0, 16), iterations: VOLTAS }, base, 256);
    return await serve(chave, lacre) ? new Uint8Array(chave) : null;
  }

  const lembrada = () => {
    try {
      const s = localStorage.getItem(CHAVE);
      return s && Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    } catch { return null; }
  };
  const lembra = (chave) => { try { localStorage.setItem(CHAVE, btoa(String.fromCharCode(...chave))); } catch { /* pede de novo na próxima */ } };

  let pacote, indice, inicio, entrega, desiste;
  const aberto = new Promise((ok, ruim) => { entrega = ok; desiste = ruim; });
  aberto.catch(() => {});
  const pedaco = (nome) => new Uint8Array(pacote, inicio + indice[nome][0], indice[nome][1]);

  async function abrePacote(chave) {
    pacote = await destranca(chave, await busca('questoes.bin'));
    const n = new DataView(pacote).getUint32(0);
    indice = JSON.parse(new TextDecoder().decode(new Uint8Array(pacote, 4, n)));
    inicio = 4 + n;
    entrega(new TextDecoder().decode(pedaco('banco.json')));
  }

  // ---------- telas de antes do app

  const mostra = (id) => ['capa', 'instala', 'senha'].forEach((x) => { $(x).hidden = x !== id; });
  const tinta = (parte) => document.querySelectorAll('.coracao').forEach((c) => c.style.setProperty('--tinta', parte));

  // Guarda o app inteiro no aparelho, para abrir sem internet. false = não deu, e ele segue pela rede.
  async function guarda() {
    if (!navigator.serviceWorker) return false;
    try {
      const r = await navigator.serviceWorker.register('sw.js');
      if (r.active) return true;
      navigator.serviceWorker.addEventListener('message', ({ data }) => {
        if (typeof data?.baixado !== 'number') return;
        const x = Math.floor(data.baixado * 100);
        tinta(data.baixado);
        $('baixa').textContent = $('aviso').textContent = x < 100 ? `Baixando o app, só nesta vez: ${x}%` : 'Pronto para usar sem internet.';
      });
      const novo = r.installing ?? r.waiting;
      return await new Promise((ok) => {
        const olha = () => novo.state === 'activated' ? ok(true) : novo.state === 'redundant' && ok(false);
        novo.addEventListener('statechange', olha);
        olha();
      });
    } catch { return false; }
  }

  function liga() {
    const s = document.createElement('script');
    s.src = 'flutter_bootstrap.js';
    s.onload = () => _flutter.loader.load({ config: { canvasKitVariant: 'full' } }).catch(falha);
    s.onerror = falha;
    document.body.append(s);
  }

  function falha() {
    mostra('capa');
    $('aviso').textContent = 'Não deu para baixar o app inteiro. Confira a internet.';
    $('denovo').hidden = false;
  }

  async function entra(chave, guardado) {
    mostra('capa');
    try {
      await guardado;
      $('aviso').textContent = '';
      tinta(.56);
      liga();
      await abrePacote(chave);
      navigator.storage?.persist?.().catch(() => {});
    } catch (e) {
      desiste(e);
      falha();
    }
  }

  async function comeca() {
    mostra('capa');
    const guardado = guarda();
    let lacre;
    try { lacre = await busca('lacre.bin'); } catch { return falha(); }
    const chave = lembrada();
    if (chave && await serve(chave, lacre)) return entra(chave, guardado);
    if (chave) $('pedido').textContent = 'A senha mudou. Digite a nova.';
    mostra('senha');
    $('palavras').focus();
    $('palavras').addEventListener('input', () => { $('recusa').textContent = ''; });
    $('senha').addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = $('senha').querySelector('button');
      if (b.disabled) return;
      b.disabled = true;
      const certa = await chaveDa($('palavras').value, lacre).catch(() => null);
      b.disabled = false;
      if (!certa) {
        $('recusa').textContent = 'Essa senha não abriu. Confira as palavras.';
        $('palavras').focus();
        return;
      }
      lembra(certa);
      $('palavras').blur();
      entra(certa, guardado);
    });
  }

  $('denovo').addEventListener('click', () => location.reload());
  $('aqui').addEventListener('click', comeca);
  addEventListener('flutter-first-frame', () => {
    $('capa').classList.add('saindo');
    setTimeout(() => $('capa').remove(), 250);
    $('senha').remove();
    $('instala').remove();
  }, { once: true });

  // No iPhone, a página não cobre a faixa do relógio nem a de baixo. A do relógio segue o theme-color, que o Flutter
  // troca a cada tela. A de baixo é o fundo da página, que o app manda por aqui.
  const fundo = (cor) => { document.documentElement.style.background = document.body.style.background = cor; };
  document.getElementById('flutterweb-theme').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();

  const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalado = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  // O app da tela de início não enxerga o que ficou no Safari. Por isso a instalação vem antes da senha.
  iphone && !instalado && !lembrada() ? mostra('instala') : comeca();

  // slice: no Safari, o Flutter lê o bloco de memória inteiro da lista que recebe, e o trecho levaria o pacote todo.
  return { banco: () => aberto, imagem: (nome) => pedaco(nome).slice(), le, grava, separa, copias, leCopia, poeCopia, tiraCopia, exporta, acesa, fundo };
})();
