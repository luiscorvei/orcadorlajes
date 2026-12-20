/* =========================================================================
 * Extrator Vetorial Espacial de PDF + Parser de Pranchas Multi-Pavimento
 * (AltoQi Eberick / TQS / AutoCAD).
 *
 * Diferenciais de alta precisão:
 * 1. Separa espacialmente múltiplos pavimentos na mesma prancha A1/A0
 *    (ex.: Subsolo à esquerda vs. Térreo à direita), nunca misturando a L1
 *    Maciça de um pavimento com a L1 Treliçada do outro.
 * 2. Extrai o ângulo exato da matriz PDF (atan2) de cada texto para saber
 *    deterministicamente se uma cota é HORIZONTAL [↔H] ou VERTICAL [↕V].
 * 3. Constrói um Grafo Espacial por Pano (L1..Ln -> cotas H/V vizinhas +
 *    vigas vizinhas + linha oficial da tabela Lajes com sobrecarga exata).
 * 4. Re-renderiza qualquer recorte (crop) direto dos vetores matemáticos do
 *    PDF em até 2560 px (zoom vetorial real, equivalente a prancha >6000 px).
 * ========================================================================= */
(function (root) {
  'use strict';

  const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  let loadPromise = null;

  // Guarda páginas abertas em memória na sessão para re-render vetorial do crop e troca de página
  const sessoesPdf = {}; // { [pdfId]: { doc, totalPaginas } }

  function uidPdf() {
    return 'pdf_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function carregarPdfJs() {
    if (root.pdfjsLib) return Promise.resolve(root.pdfjsLib);
    if (loadPromise) return loadPromise;
    loadPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PDFJS_CDN;
      s.async = true;
      s.onload = () => {
        if (!root.pdfjsLib) return reject(new Error('PDF.js não inicializou.'));
        root.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
        resolve(root.pdfjsLib);
      };
      s.onerror = () => {
        loadPromise = null;
        reject(new Error('Não foi possível carregar o leitor de PDF vetorial (sem internet).'));
      };
      document.head.appendChild(s);
    });
    return loadPromise;
  }

  function numBr(s) {
    const x = parseFloat(String(s || '').replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(x) ? x : null;
  }

  /**
   * Agrupa itens de texto em linhas visuais, MAS quebrando a linha quando há
   * um salto horizontal grande (ex.: > 12% da largura da folha), evitando
   * concatenar tabelas/plantas de colunas diferentes (Subsolo vs Térreo)!
   */
  function agruparLinhasEspaciais(itens) {
    const validos = (itens || [])
      .filter(it => it && it.str && it.str.trim())
      .slice()
      .sort((a, b) => a.y - b.y || a.x - b.x);

    const faixasY = [];
    validos.forEach(it => {
      // Só junta na mesma faixa Y se tiver mesma orientação aproximada e Y próximo
      let faixa = null;
      for (let i = faixasY.length - 1; i >= 0; i--) {
        if (Math.abs(it.y - faixasY[i].yMed) <= 0.0065) {
          faixa = faixasY[i];
          break;
        }
        if (it.y - faixasY[i].yMed > 0.015) break;
      }
      if (faixa) {
        faixa.itens.push(it);
        faixa.yMed = (faixa.yMed * (faixa.itens.length - 1) + it.y) / faixa.itens.length;
      } else {
        faixasY.push({ yMed: it.y, itens: [it] });
      }
    });

    // Dentro de cada faixa Y, separa clusters horizontais quando gap em X > 0.11
    const segmentos = [];
    faixasY.forEach(f => {
      f.itens.sort((a, b) => a.x - b.x);
      let atual = null;
      f.itens.forEach(it => {
        const wEst = it.w || 0.02;
        if (!atual || (it.x - atual.xFim) > 0.11) {
          atual = {
            y: f.yMed,
            xIni: it.x,
            xFim: it.x + wEst,
            itens: [it]
          };
          segmentos.push(atual);
        } else {
          atual.itens.push(it);
          atual.xFim = Math.max(atual.xFim, it.x + wEst);
        }
      });
    });

    return segmentos.map(seg => ({
      texto: seg.itens.map(i => i.str.trim()).join(' '),
      x: (seg.xIni + seg.xFim) / 2,
      xIni: seg.xIni,
      xFim: seg.xFim,
      y: seg.y,
      itens: seg.itens
    }));
  }

  function criarResumoVazio(titulo, xRef, yRef) {
    return {
      titulo: titulo || 'Pavimento',
      xRef: xRef === undefined ? 0.5 : xRef,
      yRef: yRef === undefined ? 0.1 : yRef,
      areaTrelicadaM2: null,
      areaMacicaM2: null,
      alturaTrelicadaCm: null,
      enchimentoTipo: null,
      blocoNome: null,
      blocosQtd: null,
      panosTrelicados: [],
      panosMacicos: [],
      detalhesPanos: {}, // { L1: { tipo: 'trelicada'|'macica', alturaCm, sobrecargaKn } }
      sobrecargaPredominanteKn: null
    };
  }

  function finalizarResumo(resumo) {
    const scs = Object.values(resumo.detalhesPanos)
      .filter(p => p.tipo === 'trelicada' && p.sobrecargaKn > 0)
      .map(p => p.sobrecargaKn);
    if (scs.length) {
      const freq = {};
      scs.forEach(s => { freq[s] = (freq[s] || 0) + 1; });
      resumo.sobrecargaPredominanteKn = Number(Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0]);
    }
    if (resumo.areaTrelicadaM2 !== null) resumo.areaTrelicadaM2 = Math.round(resumo.areaTrelicadaM2 * 100) / 100;
    if (resumo.areaMacicaM2 !== null) resumo.areaMacicaM2 = Math.round(resumo.areaMacicaM2 * 100) / 100;
    return resumo;
  }

  function processarSegmentoEmResumo(resumo, txt) {
    // 1) Tabela "Área de lajes": ex. "Treliçada 1D 12 B8/30/125 65.79"
    const mAreaTrel = txt.match(/Treli[çc]ada\s*1?D?\s+(\d{1,2})\s+([A-Z0-9\/.-]+)\s+(\d+[.,]\d{1,2})/i);
    if (mAreaTrel) {
      const h = parseInt(mAreaTrel[1], 10);
      const area = numBr(mAreaTrel[3]);
      if (h >= 7 && h <= 40) resumo.alturaTrelicadaCm = h;
      if (mAreaTrel[2] && mAreaTrel[2] !== '-') resumo.blocoNome = mAreaTrel[2];
      if (area && area > 0) resumo.areaTrelicadaM2 = (resumo.areaTrelicadaM2 || 0) + area;
      return;
    }

    const mAreaMac = txt.match(/\bMaci[çc]a\s+(\d{1,2})\s+(?:-\s+)?(\d+[.,]\d{1,2})\b/i);
    if (mAreaMac && !/^L\d/i.test(txt.trim())) {
      const area = numBr(mAreaMac[2]);
      if (area && area > 0) resumo.areaMacicaM2 = (resumo.areaMacicaM2 || 0) + area;
      return;
    }

    // 2) Tabela "Lajes": ex. "L1 Treliçada 1D 12 0 310 147 300"
    const mPanoTrel = txt.match(/\b(L\d{1,2})\s+Treli[çc]ada\s*1?D?\s+(\d{1,2})\b(.*)$/i);
    if (mPanoTrel) {
      const cod = mPanoTrel[1].toUpperCase();
      const h = parseInt(mPanoTrel[2], 10);
      if (!resumo.panosTrelicados.includes(cod)) resumo.panosTrelicados.push(cod);
      const nums = (mPanoTrel[3].match(/-?\d+(?:[.,]\d+)?/g) || []).map(numBr).filter(v => v !== null);
      const scKgf = nums.slice(-1)[0];
      const scKn = (scKgf && scKgf >= 50 && scKgf <= 1200) ? Math.round((scKgf / 100) * 10) / 10 : null;
      resumo.detalhesPanos[cod] = { tipo: 'trelicada', alturaCm: h, sobrecargaKn: scKn };
      return;
    }

    const mPanoMac = txt.match(/\b(L\d{1,2})\s+Maci[çc]a\s+(\d{1,2})\b/i);
    if (mPanoMac) {
      const cod = mPanoMac[1].toUpperCase();
      const h = parseInt(mPanoMac[2], 10);
      if (!resumo.panosMacicos.includes(cod)) resumo.panosMacicos.push(cod);
      if (!resumo.detalhesPanos[cod]) {
        resumo.detalhesPanos[cod] = { tipo: 'macica', alturaCm: h, sobrecargaKn: null };
      }
      return;
    }

    // 3) Tabela "Blocos de enchimento": ex. "1 EPS Unidirecional B8/30/125 8 30 125 132"
    if (/EPS\s+Unidirecional|\bIsopor\b/i.test(txt)) resumo.enchimentoTipo = 'eps';
    if (/Cer[âa]mic|Lajota/i.test(txt) && !resumo.enchimentoTipo) resumo.enchimentoTipo = 'ceramica';
    const mBloco = txt.match(/(?:EPS|Cer[âa]mic\w*)\s+\w+\s+([A-Z0-9\/.-]+)\s+\d+\s+\d+\s+\d+\s+(\d{1,5})\b/i);
    if (mBloco) {
      resumo.blocoNome = resumo.blocoNome || mBloco[1];
      resumo.blocosQtd = parseInt(mBloco[2], 10);
    }
  }

  /**
   * Detecta múltiplos pavimentos na mesma prancha (ex.: SUBSOLO em x=0.22 e TÉRREO em x=0.72)
   * e associa cada tabela ao pavimento correspondente em X!
   */
  function analisarPavimentosEstruturais(itens) {
    if (!Array.isArray(itens) || !itens.length) {
      return { pavimentos: [], padrao: criarResumoVazio('Geral', 0.5, 0.1) };
    }
    const segmentos = agruparLinhasEspaciais(itens);

    // Detecta cabeçalhos de plantas na metade superior da prancha (ignorando carimbo no canto inferior direito y > 0.85)
    const cabecalhos = [];
    segmentos.forEach(seg => {
      if (seg.y > 0.82) return;
      const m = seg.texto.match(/(?:FORMA|PLANTA)\s+DO\s+(PAVIMENTO\s+[A-ZÀ-Ú0-9\s-]+?)(?:\s*\(|$)/i) ||
                seg.texto.match(/\b(PAVIMENTO\s+(?:SUBSOLO|T[ÉE]RREO|SUPERIOR|COBERTURA|TIPO|\d+[º°]?))\b/i);
      if (m) {
        const titulo = m[1].trim().replace(/\s+/g, ' ');
        // Evita duplicar títulos muito próximos em X
        if (!cabecalhos.some(c => Math.abs(c.x - seg.x) < 0.18)) {
          cabecalhos.push({ titulo, x: seg.x, xIni: seg.xIni, y: seg.y });
        }
      }
    });

    cabecalhos.sort((a, b) => a.x - b.x);

    if (cabecalhos.length <= 1) {
      const unico = criarResumoVazio(cabecalhos[0] ? cabecalhos[0].titulo : 'Pavimento único', 0.5, 0.1);
      segmentos.forEach(seg => processarSegmentoEmResumo(unico, seg.texto));
      finalizarResumo(unico);
      return { pavimentos: [unico], padrao: unico };
    }

    // Divide a folha em faixas verticais (fronteira = ponto médio entre fim de um pavimento e início do próximo)
    // Observação: no Eberick, a planta fica à esquerda do seu bloco de tabelas, então o pavimento i
    // vai desde seu título xIni até o início do próximo título xIni!
    const pavs = cabecalhos.map((c, idx) => {
      const minX = idx === 0 ? 0 : (cabecalhos[idx].xIni - 0.03);
      const maxX = idx === cabecalhos.length - 1 ? 1.01 : (cabecalhos[idx + 1].xIni - 0.03);
      return Object.assign(criarResumoVazio(c.titulo, (minX + maxX) / 2, c.y), { minX, maxX });
    });

    segmentos.forEach(seg => {
      let alvo = pavs.find(p => seg.x >= p.minX && seg.x < p.maxX);
      if (!alvo) {
        alvo = pavs.slice().sort((a, b) => Math.abs(seg.x - a.xRef) - Math.abs(seg.x - b.xRef))[0];
      }
      processarSegmentoEmResumo(alvo, seg.texto);
    });

    pavs.forEach(finalizarResumo);
    // Prefere como padrão o pavimento que possui laje treliçada!
    const comTrel = pavs.filter(p => (p.areaTrelicadaM2 || 0) > 0 || p.panosTrelicados.length > 0);
    const padrao = comTrel.length ? comTrel[0] : pavs[0];
    return { pavimentos: pavs, padrao };
  }

  // Compatibilidade direta com chamadas antigas `analisarTabelasEstruturais(itens)`
  function analisarTabelasEstruturais(itens, rectNorm) {
    const res = analisarPavimentosEstruturais(itens);
    return selecionarTabelaParaRegiao(res, rectNorm);
  }

  /**
   * Escolhe automaticamente a tabela do pavimento correspondente à área recortada `rectNorm`!
   */
  function selecionarTabelaParaRegiao(analiseMulti, rectNorm) {
    if (!analiseMulti || !Array.isArray(analiseMulti.pavimentos) || !analiseMulti.pavimentos.length) {
      return criarResumoVazio('Geral', 0.5, 0.1);
    }
    if (analiseMulti.pavimentos.length === 1) return analiseMulti.pavimentos[0];
    if (!rectNorm) {
      // Se não recortou e só 1 pavimento tem laje treliçada (ex.: E01_21 onde Subsolo só tem maciça!),
      // retorna apenas o pavimento com laje treliçada sem contaminar com a L1 maciça do Subsolo!
      const comTrel = analiseMulti.pavimentos.filter(p => (p.areaTrelicadaM2 || 0) > 0 || p.panosTrelicados.length > 0);
      if (comTrel.length === 1) return comTrel[0];
      return analiseMulti.padrao;
    }
    const cx = rectNorm.x + rectNorm.w / 2;
    const dentro = analiseMulti.pavimentos.find(p => p.minX !== undefined && cx >= p.minX && cx <= p.maxX);
    if (dentro) return dentro;
    return analiseMulti.pavimentos.slice().sort((a, b) => Math.abs(cx - a.xRef) - Math.abs(cx - b.xRef))[0];
  }

  /**
   * Converte uma cota textual (ex.: "354", "168.5", "3,80") para metros prováveis
   * quando está na escala típica de planta brasileira (cm se >= 25, m se < 25).
   */
  function cotaParaMetrosTexto(str) {
    const val = numBr(str);
    if (val === null || val <= 0) return null;
    if (val >= 25 && val <= 2500) return Math.round((val / 100) * 1000) / 1000;
    if (val > 2500 && val <= 25000) return Math.round((val / 1000) * 1000) / 1000;
    if (val >= 0.30 && val < 25) return Math.round(val * 1000) / 1000;
    return null;
  }

  /**
   * Constrói o Mapa Espacial de Alta Precisão para a região recortada `rect`:
   * 1. Remapeia todas as coordenadas (x, y) para [0..100%] DENTRO DO RECORTE!
   * 2. Usa o ângulo vetorial (orient: 'H' horizontal vs 'V' vertical) para classificar cada cota!
   * 3. Para cada rótulo de laje L# dentro do recorte, monta sua vizinhança de cotas ↔H, cotas ↕V,
   *    vigas próximas e dados oficiais da tabela daquele pavimento!
   */
  function extrairCotasDaRegiao(itens, rect, tabelaPavimento) {
    if (!Array.isArray(itens) || !itens.length) return '';
    const r = (rect && rect.w > 0.02 && rect.h > 0.02) ? rect : { x: 0, y: 0, w: 1, h: 1 };
    const padX = r.w * 0.03;
    const padY = r.h * 0.03;

    const locais = itens
      .filter(it =>
        it && it.str && it.str.trim() &&
        it.x >= r.x - padX && it.x <= r.x + r.w + padX &&
        it.y >= r.y - padY && it.y <= r.y + r.h + padY
      )
      .map(it => ({
        str: it.str.trim(),
        // Coordenadas remapeadas exatamente para [0..100] da imagem recortada!
        rx: Math.max(0, Math.min(100, Math.round(((it.x - r.x) / r.w) * 100))),
        ry: Math.max(0, Math.min(100, Math.round(((it.y - r.y) / r.h) * 100))),
        orient: it.orient || 'H' // 'H' (0°) = cota horizontal ↔ | 'V' (90°) = cota vertical ↕
      }));

    if (!locais.length) return '';

    const rotulosLaje = [];
    const cotas = [];
    const vigas = [];

    locais.forEach(it => {
      const s = it.str;
      if (/^L\d{1,2}$/i.test(s)) {
        rotulosLaje.push(Object.assign({ cod: s.toUpperCase() }, it));
      } else if (/^\d{1,4}([.,]\d{1,2})?$/.test(s)) {
        const m = cotaParaMetrosTexto(s);
        // Ignora cotas muito pequenas de espessura de viga/parede (< 0.26m, como 14, 19, 20, 25) na lista principal de vãos
        if (m !== null && m >= 0.35 && m <= 16) {
          cotas.push(Object.assign({ metros: m }, it));
        }
      } else if (/^V\d{1,2}\s*\(\d+x\d+\)/i.test(s)) {
        vigas.push(it);
      }
    });

    const blocos = [];
    const det = (tabelaPavimento && tabelaPavimento.detalhesPanos) || {};

    // Remove rótulos L# duplicados (ex.: L1 da tabela lateral se entrou na borda do recorte:
    // rótulos de tabela ficam alinhados na mesma coluna X com vários L1, L2, L3 seguidos!)
    const panosPlanta = rotulosLaje.filter(l => {
      const mesmaColunaTabela = rotulosLaje.filter(o => o !== l && Math.abs(o.rx - l.rx) <= 2 && Math.abs(o.ry - l.ry) <= 18);
      return mesmaColunaTabela.length < 3;
    });

    if (panosPlanta.length) {
      blocos.push('MAPA ESPACIAL DOS PANOS DETECTADOS NA PLANTA (% x,y dentro desta imagem recortada):');
      panosPlanta
        .sort((a, b) => parseInt(a.cod.slice(1), 10) - parseInt(b.cod.slice(1), 10))
        .forEach(l => {
          const infoTab = det[l.cod];
          const tagTab = infoTab
            ? (infoTab.tipo === 'macica'
              ? ' [TABELA: LAJE MACIÇA -> NÃO INCLUIR!]'
              : ` [TABELA: Treliçada h=${infoTab.alturaCm}cm${infoTab.sobrecargaKn ? ', ' + infoTab.sobrecargaKn + ' kN/m²' : ''}]`)
            : '';

          const cotasH = cotas
            .filter(c => c.orient === 'H')
            .map(c => ({ c, d: Math.hypot((c.rx - l.rx) * 0.9, c.ry - l.ry) }))
            .filter(x => x.d <= 34)
            .sort((a, b) => a.d - b.d)
            .slice(0, 6)
            .map(x => `${x.c.metros}m@(x=${x.c.rx},y=${x.c.ry})`);

          const cotasV = cotas
            .filter(c => c.orient === 'V')
            .map(c => ({ c, d: Math.hypot(c.rx - l.rx, (c.ry - l.ry) * 0.9) }))
            .filter(x => x.d <= 34)
            .sort((a, b) => a.d - b.d)
            .slice(0, 6)
            .map(x => `${x.c.metros}m@(x=${x.c.rx},y=${x.c.ry})`);

          blocos.push(
            `- ${l.cod} em (x=${l.rx}%, y=${l.ry}%)${tagTab} | ` +
            `Cotas ↔H próximas: [${cotasH.join(', ') || 'ver imagem'}] | ` +
            `Cotas ↕V próximas: [${cotasV.join(', ') || 'ver imagem'}]`
          );
        });
    }

    // Lista compacta completa de todas as cotas H e V dentro do recorte (sem truncar a metade inferior!)
    const todasH = cotas.filter(c => c.orient === 'H').slice(0, 120).map(c => `${c.metros}m@(${c.rx},${c.ry})`);
    const todasV = cotas.filter(c => c.orient === 'V').slice(0, 120).map(c => `${c.metros}m@(${c.rx},${c.ry})`);
    if (todasH.length) blocos.push('TODAS AS COTAS HORIZONTAIS [↔H] NO RECORTE: ' + todasH.join(', '));
    if (todasV.length) blocos.push('TODAS AS COTAS VERTICAIS [↕V] NO RECORTE: ' + todasV.join(', '));
    if (vigas.length) {
      blocos.push('VIGAS NO RECORTE: ' + vigas.slice(0, 50).map(v => `${v.str}@(${v.rx},${v.ry})`).join(', '));
    }

    return blocos.join('\n');
  }

  /**
   * Re-renderiza APENAS o retângulo normalizado `rectNorm` {x, y, w, h} direto
   * dos vetores matemáticos da página do PDF em altíssima nitidez (até 2560 px)!
   */
  async function renderizarRecorteVetorial(pdfId, paginaNum, rectNorm) {
    const sess = sessoesPdf[pdfId];
    if (!sess || !sess.doc) return null;
    const page = await sess.doc.getPage(Math.min(Math.max(1, paginaNum || 1), sess.totalPaginas));
    const r = (rectNorm && rectNorm.w > 0.02 && rectNorm.h > 0.02) ? rectNorm : { x: 0, y: 0, w: 1, h: 1 };

    const vp1 = page.getViewport({ scale: 1 });
    const cropW1 = vp1.width * r.w;
    const cropH1 = vp1.height * r.h;
    const alvoPx = 2560;
    const escala = Math.min(6.0, Math.max(1.8, alvoPx / Math.max(cropW1, cropH1, 1)));
    const vp = page.getViewport({
      scale: escala,
      offsetX: -r.x * vp1.width * escala,
      offsetY: -r.y * vp1.height * escala
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(64, Math.round(cropW1 * escala));
    canvas.height = Math.max(64, Math.round(cropH1 * escala));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.93);
    return {
      previewUrl: dataUrl,
      base64: dataUrl.split(',')[1],
      mimeType: 'image/jpeg',
      width: canvas.width,
      height: canvas.height
    };
  }

  /**
   * Renderiza a página do PDF e extrai textos vetoriais com ângulo (H vs V) + multi-pavimento.
   */
  async function processarPdf(fileOuPdfId, paginaNum) {
    const pdfjs = await carregarPdfJs();
    let pdfId, doc;
    if (typeof fileOuPdfId === 'string' && sessoesPdf[fileOuPdfId]) {
      pdfId = fileOuPdfId;
      doc = sessoesPdf[pdfId].doc;
    } else {
      const buf = await fileOuPdfId.arrayBuffer();
      doc = await pdfjs.getDocument({ data: buf }).promise;
      pdfId = uidPdf();
      sessoesPdf[pdfId] = { doc, totalPaginas: doc.numPages };
    }

    const totalPaginas = doc.numPages;
    const pIdx = Math.min(Math.max(1, paginaNum || 1), totalPaginas);
    const page = await doc.getPage(pIdx);

    const vpBase = page.getViewport({ scale: 1 });
    const maiorLado = Math.max(vpBase.width, vpBase.height, 1);
    const escala = Math.min(3.5, Math.max(1.6, 2600 / maiorLado));
    const vp = page.getViewport({ scale: escala });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    let itensTexto = [];
    try {
      const tc = await page.getTextContent();
      itensTexto = (tc.items || []).map(it => {
        const tx = pdfjs.Util.transform(vp.transform, it.transform);
        // tx = [a, b, c, d, e, f]: ângulo do texto no canvas renderizado
        const angDeg = Math.abs((Math.atan2(tx[1], tx[0]) * 180) / Math.PI);
        const isVertical = angDeg >= 45 && angDeg <= 135;
        const wNorm = Math.max(0.005, (it.width ? (it.width * escala) : 12) / vp.width);
        return {
          str: it.str || '',
          x: Math.max(0, Math.min(1, tx[4] / vp.width)),
          y: Math.max(0, Math.min(1, tx[5] / vp.height)),
          w: wNorm,
          orient: isVertical ? 'V' : 'H'
        };
      });
    } catch (e) {
      itensTexto = [];
    }

    const analiseMulti = analisarPavimentosEstruturais(itensTexto);
    const tabelas = analiseMulti.padrao;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);

    return {
      pdfId,
      totalPaginas,
      pagina: pIdx,
      width: canvas.width,
      height: canvas.height,
      previewUrl: dataUrl,
      base64: dataUrl.split(',')[1],
      mimeType: 'image/jpeg',
      itensTexto,
      analiseMulti,
      tabelas
    };
  }

  const PdfParser = {
    carregarPdfJs,
    processarPdf,
    renderizarRecorteVetorial,
    analisarPavimentosEstruturais,
    analisarTabelasEstruturais,
    selecionarTabelaParaRegiao,
    extrairCotasDaRegiao,
    cotaParaMetrosTexto
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = PdfParser;
  else root.PdfParser = PdfParser;
})(typeof window !== 'undefined' ? window : globalThis);
