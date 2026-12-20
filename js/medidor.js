/* =========================================================================
 * Ferramenta Interativa de Canvas de Alta Precisão:
 * 1) Recorte com Re-renderização Vetorial (até 2560 px em PDFs) + Rotação 90°
 * 2) Filtro de Realce de Cotas (normalização de fundo branco + nitidez 3x3)
 *    para fotos de celular / prints apagados
 * 3) Seletor de Página (PDFs multi-página) e de Pavimento (pranchas c/ 2+ plantas)
 * 4) Medidor Determinístico por Clique — 0% oscilação, 100% offline.
 * ========================================================================= */
(function (root) {
  'use strict';

  function round2(x) { return Math.round((x + 1e-9) * 100) / 100; }

  function carregarImg(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Falha ao carregar imagem no editor.'));
      im.src = src;
    });
  }

  function rotacionar90(img) {
    const c = document.createElement('canvas');
    c.width = img.naturalHeight || img.height;
    c.height = img.naturalWidth || img.width;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(img, -(img.naturalWidth || img.width) / 2, -(img.naturalHeight || img.height) / 2);
    return c.toDataURL('image/jpeg', 0.93);
  }

  /**
   * Realce adaptativo para leitura de cotas:
   * 1. Estica níveis (percentil 3% -> preto, percentil 92% -> branco puro) para
   *    remover sombra de celular / fundo cinza de papel.
   * 2. Aplica máscara de nitidez leve (unsharp 3x3) para destacar algarismos finos.
   */
  function realcarCotasCanvas(ctx, w, h) {
    if (w * h > 7000000) return; // proteção de memória
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const hist = new Uint32Array(256);
    const passo = Math.max(1, Math.floor((w * h) / 120000));
    let amostras = 0;

    for (let i = 0; i < d.length; i += 4 * passo) {
      const lum = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      hist[lum]++;
      amostras++;
    }

    let pLow = 10, pHigh = 245, acum = 0;
    for (let k = 0; k < 256; k++) {
      acum += hist[k];
      if (acum <= amostras * 0.02) pLow = k;
      if (acum <= amostras * 0.88) pHigh = k;
    }
    if (pHigh - pLow < 40) { pLow = 0; pHigh = 255; }
    const escala = 255 / Math.max(1, pHigh - pLow);

    const copia = new Uint8ClampedArray(d.length);
    for (let i = 0; i < d.length; i += 4) {
      copia[i] = Math.max(0, Math.min(255, (d[i] - pLow) * escala));
      copia[i + 1] = Math.max(0, Math.min(255, (d[i + 1] - pLow) * escala));
      copia[i + 2] = Math.max(0, Math.min(255, (d[i + 2] - pLow) * escala));
      copia[i + 3] = 255;
    }

    // Nitidez 3x3 (4-vizinhos: centro 1.6, vizinhos -0.15)
    const row = w * 4;
    for (let y = 1; y < h - 1; y++) {
      const yOff = y * row;
      for (let x = 1; x < w - 1; x++) {
        const idx = yOff + x * 4;
        for (let c = 0; c < 3; c++) {
          const k = idx + c;
          const v = copia[k] * 1.6 - (copia[k - 4] + copia[k + 4] + copia[k - row] + copia[k + row]) * 0.15;
          d[k] = v < 0 ? 0 : (v > 255 ? 255 : v);
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  function recortarImagem(img, rectNorm, aplicarRealce) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const r = (rectNorm && rectNorm.w > 0.02 && rectNorm.h > 0.02) ? rectNorm : { x: 0, y: 0, w: 1, h: 1 };
    const sx = Math.max(0, Math.round(r.x * iw));
    const sy = Math.max(0, Math.round(r.y * ih));
    const sw = Math.max(10, Math.min(iw - sx, Math.round(r.w * iw)));
    const sh = Math.max(10, Math.min(ih - sy, Math.round(r.h * ih)));

    const MAX_LADO = 2560;
    let dw = sw, dh = sh;
    if (dw > MAX_LADO || dh > MAX_LADO) {
      const esc = MAX_LADO / Math.max(dw, dh);
      dw = Math.round(dw * esc);
      dh = Math.round(dh * esc);
    }
    const c = document.createElement('canvas');
    c.width = dw;
    c.height = dh;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dw, dh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
    if (aplicarRealce) realcarCotasCanvas(ctx, dw, dh);

    const dataUrl = c.toDataURL('image/jpeg', 0.93);
    return { previewUrl: dataUrl, base64: dataUrl.split(',')[1], mimeType: 'image/jpeg', width: dw, height: dh };
  }

  async function abrirEditor(arquivoInicial, opcoes) {
    let arquivo = arquivoInicial;
    if (!arquivo || arquivo.isPdf) {
      return { acao: 'ia', arquivo, modo: 'tecnica', notaUsuario: '', rectNorm: null, tabelaPavimento: null };
    }

    let imgAtual = await carregarImg(arquivo.previewUrl);
    const dlg = document.getElementById('modal');
    const body = document.getElementById('modal-body');
    const btnOk = document.getElementById('modal-ok');
    const btnCancel = document.getElementById('modal-cancel');
    if (dlg.open) dlg.close('cancel');
    dlg.classList.add('modal-lg');

    return new Promise(resolve => {
      const estado = {
        aba: (opcoes && opcoes.abaInicial) || 'recorte',
        rect: null,
        arrastando: false,
        p0: null,
        p1: null,
        calibrando: false,
        calP1: null,
        calP2: null,
        pxPorMetro: null,
        retangulos: [],
        rotacoes: 0,
        pavIdx: 'auto',
        realcar: !arquivo.origemPdf // ativado por padrão para fotos/prints; opcional em PDF vetorial nítido
      };

      function getPavimentoAtivo() {
        const multi = arquivo.analiseMulti;
        if (!multi || !Array.isArray(multi.pavimentos) || !multi.pavimentos.length) return arquivo.tabelasPdf || null;
        if (estado.pavIdx !== 'auto' && multi.pavimentos[Number(estado.pavIdx)]) {
          return multi.pavimentos[Number(estado.pavIdx)];
        }
        return root.PdfParser
          ? root.PdfParser.selecionarTabelaParaRegiao(multi, estado.rect)
          : multi.padrao;
      }

      function renderBannerPdf() {
        const box = body.querySelector('#ed-pdf-banner');
        if (!box) return;
        const tab = getPavimentoAtivo();
        if (!tab || (!tab.areaTrelicadaM2 && !(tab.panosTrelicados && tab.panosTrelicados.length))) {
          box.innerHTML = '';
          return;
        }
        box.innerHTML = `<div class="info" style="margin-bottom:.5rem;padding:.5rem .75rem">
          <b>✓ Tabela vetorial ativa (${ tab.titulo || 'PDF' }):</b>
          ${tab.areaTrelicadaM2 ? `Área Treliçada oficial = <b>${tab.areaTrelicadaM2.toFixed(2).replace('.', ',')} m²</b>` : 'Sem laje treliçada neste pavimento'}
          ${tab.panosTrelicados.length ? ` · ${tab.panosTrelicados.length} panos (${tab.panosTrelicados.join(', ')})` : ''}
          ${tab.panosMacicos.length ? ` · Ignora maciças: ${tab.panosMacicos.join(', ')}` : ''}
          ${tab.blocoNome ? ` · Bloco ${tab.blocoNome}` : ''}
        </div>`;
      }

      const paginasHtml = (arquivo.totalPaginas && arquivo.totalPaginas > 1)
        ? `<select id="ed-pagina" style="width:auto;min-height:34px;padding:.2rem .45rem" title="Trocar página do PDF">
            ${Array.from({ length: arquivo.totalPaginas }, (_, k) =>
              `<option value="${k + 1}" ${k + 1 === arquivo.pagina ? 'selected' : ''}>Pág. ${k + 1}/${arquivo.totalPaginas}</option>`).join('')}
          </select>`
        : '';

      const multi = arquivo.analiseMulti;
      const seletorPavHtml = (multi && Array.isArray(multi.pavimentos) && multi.pavimentos.length > 1)
        ? `<label class="campo">Pavimento de referência na prancha
            <select id="ed-pavimento">
              <option value="auto">Automático pela área recortada</option>
              ${multi.pavimentos.map((p, idx) =>
                `<option value="${idx}">${p.titulo} (${p.areaTrelicadaM2 ? p.areaTrelicadaM2.toFixed(2).replace('.', ',') + ' m² treliçada' : 'só maciça'})</option>`).join('')}
            </select>
          </label>`
        : '';

      body.innerHTML = `
        <div class="card-head" style="margin-bottom:.35rem">
          <h2 style="margin:0">📐 Planta do projeto</h2>
          <div class="acoes">
            ${paginasHtml}
            <button type="button" class="btn btn-sm" id="ed-girar" title="Girar imagem 90°">↻ Girar</button>
          </div>
        </div>
        <div class="seg-toggle" style="margin-bottom:.5rem">
          <button type="button" class="ativo" id="ed-tab-recorte">✂️ Ler com IA</button>
          <button type="button" id="ed-tab-medir">📏 Medir na mão</button>
        </div>
        <div id="ed-pdf-banner"></div>
        <div id="ed-instrucao" class="hint" style="margin-bottom:.4rem"></div>
        <div class="canvas-wrap" id="ed-canvas-wrap">
          <canvas id="ed-canvas"></canvas>
        </div>

        <div id="ed-painel-recorte" style="margin-top:.55rem">
          <div class="acoes" style="justify-content:space-between;align-items:center">
            <span id="ed-recorte-info" class="hint"></span>
            <button type="button" class="btn btn-sm" id="ed-limpar-recorte">Folha inteira</button>
          </div>
          <details class="mais-opcoes">
            <summary>Opções avançadas da leitura (modo IA, dica, pavimento, nitidez)</summary>
            <div class="grid g2" style="margin-top:.4rem">
              <label class="campo">Modo de leitura da IA
                <select id="ed-modo-ia">
                  <option value="tecnica" selected>🎯 Prancha Técnica (Prova dos 9)</option>
                  <option value="consenso">🔬 Consenso Duplo (2 leituras)</option>
                  <option value="rapido">⚡ Rápido (rascunho simples)</option>
                </select>
              </label>
              ${seletorPavHtml || `<label class="campo">Dica opcional para a IA
                <input id="ed-nota-ia" placeholder="Ex.: só pavimento térreo">
              </label>`}
            </div>
            ${seletorPavHtml ? `<div style="margin-top:.45rem"><label class="campo">Dica opcional para a IA
              <input id="ed-nota-ia" placeholder="Ex.: considerar vigotas no menor vão">
            </label></div>` : ''}
            <label class="campo check" style="margin-top:.45rem;font-size:.84rem;color:var(--texto)">
              <input type="checkbox" id="ed-realcar" ${estado.realcar ? 'checked' : ''}>
              Realçar contraste/nitidez das cotas (ideal p/ foto de celular)
            </label>
          </details>
        </div>

        <div id="ed-painel-medir" style="display:none;margin-top:.55rem">
          <div class="acoes" style="margin-bottom:.45rem">
            <button type="button" class="btn btn-sm btn-primary" id="ed-calibrar">1. Calibrar escala (marcar 1 medida)</button>
            <span id="ed-escala-info" class="hint" style="align-self:center">Toque nos 2 cantos de uma parede com medida conhecida.</span>
          </div>
          <div id="ed-box-escala" class="calibrar-inline" style="display:none">
            <span style="font-size:.85rem;font-weight:600">Medida real entre os 2 pontos (m):</span>
            <input id="ed-metros-escala" type="number" step="any" min="0.1" inputmode="decimal" placeholder="Ex.: 3,54" style="width:105px;min-height:36px">
            <button type="button" class="btn btn-sm btn-verde" id="ed-ok-escala">Confirmar</button>
          </div>
          <div id="ed-lista-medidos"></div>
        </div>
      `;

      const canvas = body.querySelector('#ed-canvas');
      const ctx = canvas.getContext('2d');
      const inst = body.querySelector('#ed-instrucao');
      const pRec = body.querySelector('#ed-painel-recorte');
      const pMed = body.querySelector('#ed-painel-medir');
      const recInfo = body.querySelector('#ed-recorte-info');
      const escInfo = body.querySelector('#ed-escala-info');
      const listaMed = body.querySelector('#ed-lista-medidos');

      const boxEscala = body.querySelector('#ed-box-escala');
      const inpEscala = body.querySelector('#ed-metros-escala');

      function ajustarCanvas() {
        const maxW = Math.min(800, window.innerWidth - 36);
        const maxH = Math.min(360, Math.max(220, Math.round(window.innerHeight * 0.44)));
        const iw = imgAtual.naturalWidth || imgAtual.width;
        const ih = imgAtual.naturalHeight || imgAtual.height;
        const esc = Math.min(maxW / iw, maxH / ih, 1);
        canvas.width = Math.max(200, Math.round(iw * esc));
        canvas.height = Math.max(150, Math.round(ih * esc));
        desenhar();
      }

      function posCanvas(ev) {
        const r = canvas.getBoundingClientRect();
        const x = (ev.clientX - r.left) * (canvas.width / r.width);
        const y = (ev.clientY - r.top) * (canvas.height / r.height);
        return { x: Math.max(0, Math.min(canvas.width, x)), y: Math.max(0, Math.min(canvas.height, y)) };
      }

      function recalcularMedidos() {
        if (!estado.pxPorMetro) return;
        estado.retangulos.forEach(ret => {
          const wM = round2((ret.w * canvas.width) / estado.pxPorMetro);
          const hM = round2((ret.h * canvas.height) / estado.pxPorMetro);
          if (ret.dir === 'h') { ret.vaoM = wM; ret.largM = hM; }
          else if (ret.dir === 'v') { ret.vaoM = hM; ret.largM = wM; }
          else { ret.vaoM = Math.min(wM, hM); ret.largM = Math.max(wM, hM); }
        });
      }

      function renderListaMedidos() {
        if (!estado.retangulos.length) {
          listaMed.innerHTML = '<p class="hint">Depois de calibrar a escala, arraste retângulos sobre cada ambiente da planta.</p>';
          return;
        }
        const totalArea = estado.retangulos.reduce((s, r) => s + r.vaoM * r.largM, 0);
        listaMed.innerHTML = `<div class="tabela-wrap"><table class="edit">
          <thead><tr><th>Ambiente</th><th>Vão (m)</th><th>Largura (m)</th><th>Área</th><th>Vigota</th><th></th></tr></thead>
          <tbody>${estado.retangulos.map((r, i) => `<tr>
            <td><input data-mi="${i}" data-mk="nome" value="${r.nome.replace(/"/g, '&quot;')}" style="min-width:105px"></td>
            <td><input data-mi="${i}" data-mk="vaoM" type="number" step="any" min="0" value="${r.vaoM}" style="width:74px"></td>
            <td><input data-mi="${i}" data-mk="largM" type="number" step="any" min="0" value="${r.largM}" style="width:74px"></td>
            <td class="num">${(r.vaoM * r.largM).toFixed(2).replace('.', ',')} m²</td>
            <td><button type="button" class="btn btn-sm" data-m-inv="${i}" title="Inverter vão e largura">⇄</button></td>
            <td><button type="button" class="btn btn-icon btn-sm btn-vermelho" data-m-del="${i}">✕</button></td>
          </tr>`).join('')}</tbody>
        </table></div>
        <div class="hint" style="margin-top:.3rem"><b>Total medido: ${totalArea.toFixed(2).replace('.', ',')} m²</b> (${estado.retangulos.length} ambiente(s)) · Você pode digitar o valor exato da cota em qualquer linha.</div>`;
      }

      function desenhar() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(imgAtual, 0, 0, canvas.width, canvas.height);

        if (estado.aba === 'recorte') {
          const r = estado.rect;
          if (r && r.w > 0.01 && r.h > 0.01) {
            const x = r.x * canvas.width, y = r.y * canvas.height;
            const w = r.w * canvas.width, h = r.h * canvas.height;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
            ctx.fillRect(0, 0, canvas.width, y);
            ctx.fillRect(0, y + h, canvas.width, canvas.height - (y + h));
            ctx.fillRect(0, y, x, h);
            ctx.fillRect(x + w, y, canvas.width - (x + w), h);
            ctx.strokeStyle = '#2563eb';
            ctx.lineWidth = 2.5;
            ctx.strokeRect(x, y, w, h);
          }
          recInfo.textContent = r
            ? `Recorte ativo (${Math.round(r.w * 100)}% × ${Math.round(r.h * 100)}%${arquivo.pdfId ? ' · zoom vetorial 2560px' : ''})`
            : 'Folha inteira (dica: recorte só o pavimento desejado!).';
          renderBannerPdf();
        } else {
          if (estado.calP1 && estado.calP2) {
            ctx.strokeStyle = '#dc2626';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(estado.calP1.x, estado.calP1.y);
            ctx.lineTo(estado.calP2.x, estado.calP2.y);
            ctx.stroke();
            [estado.calP1, estado.calP2].forEach(pt => {
              ctx.fillStyle = '#dc2626';
              ctx.beginPath(); ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2); ctx.fill();
            });
          } else if (estado.calP1) {
            ctx.fillStyle = '#dc2626';
            ctx.beginPath(); ctx.arc(estado.calP1.x, estado.calP1.y, 5, 0, Math.PI * 2); ctx.fill();
          }

          estado.retangulos.forEach(ret => {
            const x = ret.x * canvas.width, y = ret.y * canvas.height;
            const w = ret.w * canvas.width, h = ret.h * canvas.height;
            ctx.fillStyle = 'rgba(31, 78, 121, 0.18)';
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = '#1f4e79';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, w, h);
            ctx.fillStyle = '#1f4e79';
            ctx.font = 'bold 11px system-ui, sans-serif';
            ctx.fillText(`${ret.nome}: ${ret.vaoM}×${ret.largM}m`, x + 4, y + 14);
          });

          if (estado.arrastando && estado.p0 && estado.p1 && !estado.calibrando) {
            const x = Math.min(estado.p0.x, estado.p1.x);
            const y = Math.min(estado.p0.y, estado.p1.y);
            const w = Math.abs(estado.p1.x - estado.p0.x);
            const h = Math.abs(estado.p1.y - estado.p0.y);
            ctx.strokeStyle = '#16a34a';
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 3]);
            ctx.strokeRect(x, y, w, h);
            ctx.setLineDash([]);
          }
        }
      }

      function atualizarAba() {
        const isRec = estado.aba === 'recorte';
        body.querySelector('#ed-tab-recorte').classList.toggle('ativo', isRec);
        body.querySelector('#ed-tab-medir').classList.toggle('ativo', !isRec);
        pRec.style.display = isRec ? '' : 'none';
        pMed.style.display = isRec ? 'none' : '';
        inst.textContent = isRec
          ? 'Arraste um retângulo apenas sobre a planta do pavimento que deseja orçar (ignora outros pavimentos e amplia as cotas em alta definição).'
          : (estado.pxPorMetro
            ? 'Escala calibrada! Arraste retângulos sobre cada ambiente para medir automaticamente.'
            : 'Passo 1: clique em "Calibrar escala" e marque as duas pontas de uma cota conhecida na planta.');
        btnOk.textContent = isRec ? '✨ Ler planta com IA' : '✓ Importar medidas manuais';
        btnOk.className = 'btn ' + (isRec ? 'btn-primary' : 'btn-verde');
        desenhar();
        if (!isRec) renderListaMedidos();
      }

      canvas.onpointerdown = ev => {
        canvas.setPointerCapture(ev.pointerId);
        const pt = posCanvas(ev);
        if (estado.aba === 'medir' && estado.calibrando) {
          if (!estado.calP1) {
            estado.calP1 = pt;
            escInfo.textContent = 'Agora clique no 2º ponto da cota conhecida.';
            desenhar();
          } else {
            estado.calP2 = pt;
            desenhar();
            const distPx = Math.hypot(estado.calP2.x - estado.calP1.x, estado.calP2.y - estado.calP1.y);
            if (distPx < 10) {
              estado.calP1 = null; estado.calP2 = null;
              escInfo.textContent = 'Pontos muito próximos. Toque novamente nas duas extremidades da cota.';
              desenhar();
              return;
            }
            boxEscala.style.display = 'flex';
            inpEscala.value = '';
            inpEscala.focus();
            escInfo.textContent = 'Digite abaixo quantos metros tem essa linha vermelha:';
          }
          return;
        }
        estado.arrastando = true;
        estado.p0 = pt;
        estado.p1 = pt;
      };

      canvas.onpointermove = ev => {
        if (!estado.arrastando) return;
        estado.p1 = posCanvas(ev);
        if (estado.aba === 'recorte') {
          const x = Math.min(estado.p0.x, estado.p1.x) / canvas.width;
          const y = Math.min(estado.p0.y, estado.p1.y) / canvas.height;
          const w = Math.abs(estado.p1.x - estado.p0.x) / canvas.width;
          const h = Math.abs(estado.p1.y - estado.p0.y) / canvas.height;
          estado.rect = (w > 0.03 && h > 0.03) ? { x, y, w, h } : null;
        }
        desenhar();
      };

      canvas.onpointerup = () => {
        if (!estado.arrastando) return;
        estado.arrastando = false;
        if (estado.aba === 'medir' && estado.pxPorMetro && estado.p0 && estado.p1) {
          const x = Math.min(estado.p0.x, estado.p1.x) / canvas.width;
          const y = Math.min(estado.p0.y, estado.p1.y) / canvas.height;
          const w = Math.abs(estado.p1.x - estado.p0.x) / canvas.width;
          const h = Math.abs(estado.p1.y - estado.p0.y) / canvas.height;
          if (w * canvas.width > 12 && h * canvas.height > 12) {
            const wM = round2((w * canvas.width) / estado.pxPorMetro);
            const hM = round2((h * canvas.height) / estado.pxPorMetro);
            estado.retangulos.push({
              nome: `Pano ${estado.retangulos.length + 1}`,
              x, y, w, h, dir: 'auto',
              vaoM: Math.min(wM, hM),
              largM: Math.max(wM, hM)
            });
            renderListaMedidos();
          }
        }
        desenhar();
      };

      body.querySelector('#ed-tab-recorte').onclick = () => { estado.aba = 'recorte'; atualizarAba(); };
      body.querySelector('#ed-tab-medir').onclick = () => { estado.aba = 'medir'; atualizarAba(); };
      body.querySelector('#ed-limpar-recorte').onclick = () => { estado.rect = null; desenhar(); };
      body.querySelector('#ed-realcar').onchange = e => { estado.realcar = e.target.checked; };
      const selPav = body.querySelector('#ed-pavimento');
      if (selPav) selPav.onchange = e => { estado.pavIdx = e.target.value; renderBannerPdf(); };

      const selPag = body.querySelector('#ed-pagina');
      if (selPag) {
        selPag.onchange = async e => {
          if (!root.PdfParser || !arquivo.pdfId) return;
          const nPag = parseInt(e.target.value, 10) || 1;
          inst.textContent = `Renderizando página ${nPag}…`;
          try {
            const parsed = await root.PdfParser.processarPdf(arquivo.pdfId, nPag);
            arquivo = Object.assign({}, arquivo, parsed, { tabelasPdf: parsed.tabelas });
            imgAtual = await carregarImg(arquivo.previewUrl);
            estado.rect = null; estado.rotacoes = 0; estado.retangulos = []; estado.pxPorMetro = null;
            ajustarCanvas();
            atualizarAba();
          } catch (err) {
            inst.textContent = 'Erro ao trocar página: ' + err.message;
          }
        };
      }

      body.querySelector('#ed-calibrar').onclick = () => {
        estado.calibrando = true;
        estado.calP1 = null;
        estado.calP2 = null;
        boxEscala.style.display = 'none';
        escInfo.textContent = 'Toque no 1º canto da parede com medida conhecida.';
        desenhar();
      };
      body.querySelector('#ed-ok-escala').onclick = () => {
        if (!estado.calP1 || !estado.calP2) return;
        const distPx = Math.hypot(estado.calP2.x - estado.calP1.x, estado.calP2.y - estado.calP1.y);
        const metros = parseFloat(String(inpEscala.value || '').replace(',', '.'));
        if (Number.isFinite(metros) && metros > 0) {
          estado.pxPorMetro = distPx / metros;
          estado.calibrando = false;
          boxEscala.style.display = 'none';
          escInfo.innerHTML = `<b>✓ Escala calibrada</b> (${metros.toFixed(2).replace('.', ',')} m). Agora arraste sobre cada cômodo!`;
          recalcularMedidos();
          renderListaMedidos();
          atualizarAba();
        } else {
          inpEscala.focus();
        }
      };
      body.querySelector('#ed-girar').onclick = async () => {
        const novoUrl = rotacionar90(imgAtual);
        imgAtual = await carregarImg(novoUrl);
        estado.rotacoes = (estado.rotacoes + 1) % 4;
        estado.rect = null;
        estado.calP1 = null;
        estado.calP2 = null;
        estado.pxPorMetro = null;
        estado.retangulos = [];
        ajustarCanvas();
        if (estado.aba === 'medir') renderListaMedidos();
      };

      listaMed.oninput = ev => {
        const el = ev.target;
        if (el.dataset.mi === undefined) return;
        const r = estado.retangulos[Number(el.dataset.mi)];
        if (!r) return;
        if (el.dataset.mk === 'nome') r.nome = el.value;
        else r[el.dataset.mk] = parseFloat(String(el.value).replace(',', '.')) || 0;
        desenhar();
      };
      listaMed.onclick = ev => {
        const inv = ev.target.closest('[data-m-inv]');
        if (inv) {
          const r = estado.retangulos[Number(inv.dataset.mInv)];
          const tmp = r.vaoM; r.vaoM = r.largM; r.largM = tmp;
          renderListaMedidos(); desenhar();
          return;
        }
        const del = ev.target.closest('[data-m-del]');
        if (del) {
          estado.retangulos.splice(Number(del.dataset.mDel), 1);
          renderListaMedidos(); desenhar();
        }
      };

      dlg.returnValue = '';
      btnCancel.onclick = () => dlg.close('cancel');
      const onClose = async () => {
        dlg.removeEventListener('close', onClose);
        if (dlg.returnValue !== 'ok') return resolve(null);

        if (estado.aba === 'medir') {
          const tab = getPavimentoAtivo();
          const scDef = (tab && tab.sobrecargaPredominanteKn) || 2.0;
          const ambs = estado.retangulos
            .filter(r => r.vaoM > 0 && r.largM > 0)
            .map(r => ({
              nome: r.nome,
              vao: r.vaoM,
              largura: r.largM,
              sobrecargaSugerida: scDef,
              confianca: 'alta',
              observacao: 'Medido manualmente por clique na planta (escala calibrada)',
              descontos: []
            }));
          return resolve({ acao: 'medido', ambientes: ambs, arquivoOriginal: arquivo, tabelaPavimento: tab });
        }

        const modo = body.querySelector('#ed-modo-ia').value;
        const notaEl = body.querySelector('#ed-nota-ia');
        const notaUsuario = notaEl ? notaEl.value.trim() : '';
        const tabelaPavimento = getPavimentoAtivo();
        let arquivoFinal = arquivo;

        // Re-renderização vetorial nativa do recorte (zoom vetorial puro em 2560px!) quando é PDF sem rotação
        if (arquivo.pdfId && root.PdfParser && estado.rect && estado.rotacoes === 0 && !estado.realcar) {
          try {
            const vec = await root.PdfParser.renderizarRecorteVetorial(arquivo.pdfId, arquivo.pagina, estado.rect);
            if (vec) arquivoFinal = Object.assign({}, arquivo, vec);
          } catch (e) {
            const rec = recortarImagem(imgAtual, estado.rect, false);
            arquivoFinal = Object.assign({}, arquivo, rec);
          }
        } else if (estado.rect || estado.rotacoes > 0 || estado.realcar) {
          let imgFonte = imgAtual;
          if (arquivo.pdfId && root.PdfParser && estado.rect && estado.rotacoes === 0) {
            try {
              const vec = await root.PdfParser.renderizarRecorteVetorial(arquivo.pdfId, arquivo.pagina, estado.rect);
              if (vec) {
                imgFonte = await carregarImg(vec.previewUrl);
                const recRealcado = recortarImagem(imgFonte, { x: 0, y: 0, w: 1, h: 1 }, estado.realcar);
                arquivoFinal = Object.assign({}, arquivo, recRealcado);
              }
            } catch (e) {}
          }
          if (arquivoFinal === arquivo) {
            const rec = recortarImagem(imgFonte, estado.rect, estado.realcar);
            arquivoFinal = Object.assign({}, arquivo, rec);
          }
        }

        resolve({
          acao: 'ia',
          arquivo: arquivoFinal,
          arquivoOriginal: arquivo,
          modo,
          notaUsuario,
          rectNorm: estado.rotacoes === 0 ? estado.rect : null,
          tabelaPavimento
        });
      };
      dlg.addEventListener('close', onClose);

      ajustarCanvas();
      atualizarAba();
      renderBannerPdf();
      dlg.showModal();
    });
  }

  const Medidor = { abrirEditor, recortarImagem, rotacionar90, realcarCotasCanvas };
  if (typeof module !== 'undefined' && module.exports) module.exports = Medidor;
  else root.Medidor = Medidor;
})(typeof window !== 'undefined' ? window : globalThis);
