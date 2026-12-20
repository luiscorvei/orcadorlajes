/* =========================================================================
 * Módulo de IA (Visão Multimodal) de Alta Precisão para Plantas e Croquis.
 * Arquitetura anti-oscilação:
 * 1. Grounding vetorial: injeta tabelas e cotas exatas extraídas do PDF.
 * 2. Prova dos 9 matemática: compara Σ(vão × largura − descontos) com a
 *    tabela oficial "Área de lajes" da prancha e verifica panos faltantes.
 * 3. Auto-correção: se o erro passar de 3,5% ou faltar pano, dispara uma
 *    2ª passada corretiva com o diagnóstico exato e fica com o menor erro.
 * 4. Consenso Duplo: opcionalmente executa 2 leituras independentes e
 *    cruza ambiente por ambiente, destacando qualquer divergência.
 * ========================================================================= */
(function (root) {
  'use strict';

  const KEY_STORAGE = 'orcador_lajes_ia_key_v1';
  const MODEL_STORAGE = 'orcador_lajes_ia_model_v1';
  const MODELO_PADRAO = 'gemini-3.5-flash-lite';
  const MODELOS_DESCONTINUADOS = new Set([
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-2.0-flash-lite',
    'gemini-1.5-flash',
    'gemini-1.5-pro'
  ]);

  function normalizarNomeModelo(m) {
    return String(m || '').trim().replace(/^models\//i, '');
  }

  function getConfig() {
    try {
      let modelo = normalizarNomeModelo(localStorage.getItem(MODEL_STORAGE)) || MODELO_PADRAO;
      if (MODELOS_DESCONTINUADOS.has(modelo)) {
        modelo = MODELO_PADRAO;
        localStorage.setItem(MODEL_STORAGE, modelo);
      }
      return {
        apiKey: (localStorage.getItem(KEY_STORAGE) || '').trim(),
        modelo
      };
    } catch (e) {
      return { apiKey: '', modelo: MODELO_PADRAO };
    }
  }

  function setConfig(apiKey, modelo) {
    try {
      localStorage.setItem(KEY_STORAGE, String(apiKey || '').trim());
      localStorage.setItem(MODEL_STORAGE, normalizarNomeModelo(modelo) || MODELO_PADRAO);
      return true;
    } catch (e) {
      return false;
    }
  }

  function lerArquivoComoDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
      fr.readAsDataURL(file);
    });
  }

  async function prepararArquivo(file, onStatus) {
    if (!file) throw new Error('Nenhum arquivo selecionado.');
    const tipo = (file.type || '').toLowerCase();
    const isPdf = tipo === 'application/pdf' || /\.pdf$/i.test(file.name || '');

    if (isPdf) {
      if (file.size > 20 * 1024 * 1024) {
        throw new Error('PDF maior que 20 MB. Envie apenas a página da planta ou tire um print/foto.');
      }
      // Tenta extração vetorial + renderização em alta nitidez via PdfParser (PDF.js)
      if (root.PdfParser) {
        try {
          if (typeof onStatus === 'function') onStatus('Renderizando PDF em alta nitidez e extraindo tabelas vetoriais…');
          const parsed = await root.PdfParser.processarPdf(file, 1);
          return {
            nome: parsed.nome || file.name,
            isPdf: false, // já renderizado em imagem nítida para recorte e medição por clique!
            origemPdf: true,
            pdfId: parsed.pdfId,
            totalPaginas: parsed.totalPaginas,
            pagina: parsed.pagina,
            width: parsed.width,
            height: parsed.height,
            mimeType: parsed.mimeType,
            base64: parsed.base64,
            previewUrl: parsed.previewUrl,
            itensTexto: parsed.itensTexto,
            analiseMulti: parsed.analiseMulti,
            tabelasPdf: parsed.tabelas
          };
        } catch (e) {
          // Fallback offline: envia o PDF bruto direto ao Gemini
        }
      }
      const dataUrl = await lerArquivoComoDataUrl(file);
      return {
        nome: file.name,
        isPdf: true,
        origemPdf: true,
        mimeType: 'application/pdf',
        base64: dataUrl.split(',')[1],
        previewUrl: URL.createObjectURL(file),
        itensTexto: [],
        tabelasPdf: null
      };
    }

    if (!tipo.startsWith('image/') && !/\.(jpe?g|png|webp|bmp|gif)$/i.test(file.name || '')) {
      throw new Error('Formato não suportado. Envie foto (JPG, PNG, WebP) ou PDF.');
    }

    const dataUrl = await lerArquivoComoDataUrl(file);
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Não foi possível abrir a imagem.'));
      im.src = dataUrl;
    });

    const MAX_LADO = 2560;
    let w = Math.max(1, img.naturalWidth || img.width || 1);
    let h = Math.max(1, img.naturalHeight || img.height || 1);
    if (w > MAX_LADO || h > MAX_LADO) {
      const escala = MAX_LADO / Math.max(w, h);
      w = Math.max(1, Math.round(w * escala));
      h = Math.max(1, Math.round(h * escala));
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const comprimida = canvas.toDataURL('image/jpeg', 0.92);
    return {
      nome: file.name,
      isPdf: false,
      origemPdf: false,
      width: w,
      height: h,
      mimeType: 'image/jpeg',
      base64: comprimida.split(',')[1],
      previewUrl: comprimida,
      itensTexto: [],
      tabelasPdf: null
    };
  }

  /* ---------------------------------------------------------------------
   * Prompt e schema JSON com âncoras de validação (Prova dos 9)
   * ------------------------------------------------------------------- */
  const PROMPT_SISTEMA = [
    'Você é um engenheiro civil orçamentista especialista em lajes pré-moldadas treliçadas no Brasil (AltoQi Eberick, TQS, AutoCAD e croquis de obra).',
    'Analise a imagem ou PDF e extraia TODOS os panos/ambientes que receberão LAJE PRÉ-MOLDADA TRELIÇADA, seguindo estritamente estas regras:',
    '1. UNIDADES EM METROS: converta qualquer cota em centímetros (ex.: 354 -> 3.54, 168.5 -> 1.685) ou milímetros (ex.: 3540 -> 3.54) para METROS.',
    '2. TABELAS DE REFERÊNCIA (ÂNCORA): se a prancha contiver tabela "Área de lajes" ou "Lajes", extraia exatamente "areaTotalTabelaProjeto" (soma da área de laje Treliçada 1D em m²) e "panosTrelicadosTabela" (códigos como ["L1","L2","L5",...]). EXCLUA lajes marcadas como "Maciça", escadas, poços de elevador, shafts e vazios (X).',
    '3. VÃO vs. LARGURA (MEDIDA INTERNA ENTRE FACES DE VIGAS): preencha PRIMEIRO "memoriaMedida" transcrevendo as cotas brutas vistas na planta (ex.: "H=354cm, V=237cm, símbolo vigota vertical") e "direcaoVigota" ("horizontal", "vertical" ou "menor_vao"). Se houver símbolo de direção das vigotas (barra dupla / seta), "vao" é a medida interna na direção das vigotas e "largura" é a perpendicular. Caso contrário, use direcaoVigota="menor_vao", "vao" = menor medida interna e "largura" = maior medida.',
    '4. PANOS EM L OU IRREGULARES: divida em retângulos (ex.: "L5 - trecho A" e "L5 - trecho B") mantendo o mesmo "codigoPano" (ex.: "L5") para não duplicar nem omitir área.',
    '5. DESCONTOS INTERNOS: inclua aberturas (escada, shaft) ou trechos de laje maciça dentro de um pano em "descontos" (a e b em metros).',
    '6. VERIFICAÇÃO DE SOMA: antes de responder, verifique mentalmente se Σ(vao × largura − descontos) bate com "areaTotalTabelaProjeto" (quando existir tabela). Se divergir, revise se não somou espessura de viga por engano ou esqueceu algum pano curto (beiral/faixa).',
    '7. NÃO INVENTE MEDIDAS: se alguma cota estiver ilegível, marque confianca="baixa" e explique em "observacao".',
    '8. SOBRECARGA (kN/m²): leia da tabela (ex.: 300 kgf/m² -> 3.0; 100 kgf/m² -> 1.0). Se não houver tabela, sugira 1.0 (forro), 2.0 (residencial), 3.0 (comercial/garagem).'
  ].join('\n');

  const RESPONSE_SCHEMA = {
    type: 'OBJECT',
    properties: {
      resumo: { type: 'STRING' },
      areaTotalTabelaProjeto: { type: 'NUMBER' },
      panosTrelicadosTabela: { type: 'ARRAY', items: { type: 'STRING' } },
      enchimentoDetectado: { type: 'STRING', enum: ['eps', 'ceramica', 'desconhecido'] },
      alturaLajeCm: { type: 'NUMBER' },
      avisosGerais: { type: 'ARRAY', items: { type: 'STRING' } },
      ambientes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            codigoPano: { type: 'STRING' },
            nome: { type: 'STRING' },
            memoriaMedida: { type: 'STRING' },
            direcaoVigota: { type: 'STRING', enum: ['horizontal', 'vertical', 'menor_vao'] },
            vao: { type: 'NUMBER' },
            largura: { type: 'NUMBER' },
            sobrecargaSugerida: { type: 'NUMBER' },
            confianca: { type: 'STRING', enum: ['alta', 'media', 'baixa'] },
            observacao: { type: 'STRING' },
            descontos: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  tipo: { type: 'STRING', enum: ['abertura', 'macica'] },
                  a: { type: 'NUMBER' },
                  b: { type: 'NUMBER' },
                  descricao: { type: 'STRING' }
                },
                required: ['tipo', 'a', 'b']
              }
            }
          },
          required: ['nome', 'vao', 'largura', 'confianca']
        }
      }
    },
    required: ['ambientes']
  };

  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const round2 = x => Math.round((Number(x) || 0) * 100) / 100;

  /* Cache local: a mesma planta (+ mesmo modo + mesma dica) não chama a API duas vezes. */
  const CACHE_KEY = 'orcador_lajes_ia_cache_v2';
  const CACHE_MAX = 25;
  function hashTexto(s) {
    let h1 = 0x811c9dc5, h2 = 5381;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = (Math.imul(h2, 33) + c) >>> 0;
    }
    return h1.toString(36) + h2.toString(36) + s.length.toString(36);
  }
  function cacheLer() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '[]'); } catch (e) { return []; }
  }
  function cacheBuscar(chave) {
    const item = cacheLer().find(x => x.k === chave);
    return item ? item.d : null;
  }
  function cacheGravar(chave, dados) {
    try {
      const lista = cacheLer().filter(x => x.k !== chave);
      lista.push({ k: chave, d: dados });
      localStorage.setItem(CACHE_KEY, JSON.stringify(lista.slice(-CACHE_MAX)));
    } catch (e) {}
  }
  function limparCache() {
    try { localStorage.removeItem(CACHE_KEY); } catch (e) {}
  }

  function pontuarModelo(nome) {
    let s = 0;
    if (/^gemini-3\.5/i.test(nome)) s += 50;
    else if (/^gemini-3/i.test(nome)) s += 40;
    else if (/^gemini-2\.5-pro/i.test(nome)) s += 30;
    else if (/^gemini-2\.5-flash-lite/i.test(nome)) s += 20;
    if (/flash/i.test(nome)) s += 5;
    if (/preview|exp/i.test(nome)) s -= 3;
    return s;
  }

  async function listarModelosDisponiveis(apiKey) {
    const chave = String(apiKey || '').trim();
    if (!chave) throw new Error('Informe a chave da API Gemini.');
    const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(chave)}`;
    const resp = await fetch(url);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = (data && data.error && data.error.message) || `Erro HTTP ${resp.status}`;
      throw new Error(msg);
    }
    return (data.models || [])
      .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map(m => normalizarNomeModelo(m.name))
      .filter(nome =>
        /^gemini-(3|2\.5)/i.test(nome) &&
        !MODELOS_DESCONTINUADOS.has(nome) &&
        !/embedding|tts|image|audio|live|robotics|computer-use|veo|imagen|aqa|thinking-exp/i.test(nome)
      )
      .sort((a, b) => pontuarModelo(b) - pontuarModelo(a));
  }

  async function chamarModelo(apiKey, modelo, body) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 55000) : null;
    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined
      });
    } catch (e) {
      if (e && e.name === 'AbortError') {
        throw { tipo: 'lotado', status: 504, message: 'Tempo limite excedido aguardando resposta da IA.' };
      }
      throw { tipo: 'rede', message: 'Sem conexão com a internet ou falha ao acessar a API Gemini.' };
    } finally {
      if (timer) clearTimeout(timer);
    }

    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = (payload && payload.error && payload.error.message) || `Erro HTTP ${resp.status}`;
      const sobrecarregado = resp.status === 503 || resp.status === 429 || /high demand|overloaded|unavailable|resource exhausted/i.test(msg);
      const indisponivel = resp.status === 404 || /no longer available|not found|not supported for generateContent/i.test(msg);
      throw {
        tipo: sobrecarregado ? 'lotado' : (indisponivel ? 'indisponivel' : 'erro'),
        status: resp.status,
        message: msg
      };
    }
    return payload;
  }

  function extrairJsonDaResposta(payload) {
    const cand = payload && payload.candidates && payload.candidates[0];
    if (!cand) {
      const bloqueio = payload && payload.promptFeedback && payload.promptFeedback.blockReason;
      if (bloqueio) throw new Error('Imagem bloqueada pelo filtro da API (' + bloqueio + ').');
      throw new Error('A IA não retornou candidatos para esta imagem.');
    }
    const parts = (cand.content && Array.isArray(cand.content.parts)) ? cand.content.parts : [];
    const partesTexto = parts.filter(p => !p.thought && typeof p.text === 'string' && p.text.trim());
    const brutas = partesTexto.length ? partesTexto : parts.filter(p => typeof p.text === 'string' && p.text.trim());

    for (let i = brutas.length - 1; i >= 0; i--) {
      const txt = brutas[i].text.trim();
      const tentativas = [
        txt,
        txt.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
      ];
      const ini = txt.indexOf('{');
      const fim = txt.lastIndexOf('}');
      if (ini >= 0 && fim > ini) tentativas.push(txt.slice(ini, fim + 1));

      for (const t of tentativas) {
        try {
          const obj = JSON.parse(t);
          if (obj && Array.isArray(obj.ambientes)) return obj;
        } catch (e) {}
      }
    }
    throw new Error('A IA não conseguiu extrair um JSON válido das cotas. Tente recortar só a planta do pavimento.');
  }

  /* ---------------------------------------------------------------------
   * Pós-processador Determinístico de Engenharia (corrige unidades cm/mm -> m,
   * garante invariante menor_vao, remove lajes maciças da tabela oficial e
   * injeta sobrecargas exatas por pano lidas da tabela vetorial do PDF).
   * ------------------------------------------------------------------- */
  function normalizarMedidaMetros(val) {
    const x = Number(val) || 0;
    if (x <= 0) return { valor: 0, converteu: false };
    if (x >= 25 && x <= 2500) return { valor: Math.round((x / 100) * 1000) / 1000, converteu: 'cm→m' };
    if (x > 2500) return { valor: Math.round((x / 1000) * 1000) / 1000, converteu: 'mm→m' };
    return { valor: Math.round(x * 1000) / 1000, converteu: false };
  }

  function sanitizarAmbientes(dados, tabelasPdf) {
    if (!dados || !Array.isArray(dados.ambientes)) return dados;
    const macicosSet = new Set(((tabelasPdf && tabelasPdf.panosMacicos) || []).map(c => c.toUpperCase()));
    const trelSet = new Set(((tabelasPdf && tabelasPdf.panosTrelicados) || []).map(c => c.toUpperCase()));
    const detalhes = (tabelasPdf && tabelasPdf.detalhesPanos) || {};
    const avisos = Array.isArray(dados.avisosGerais) ? dados.avisosGerais.slice() : [];

    const limpos = [];
    dados.ambientes.forEach(a => {
      const codMatch = (`${a.codigoPano || ''} ${a.nome || ''}`).toUpperCase().match(/\bL\d{1,2}\b/);
      const cod = codMatch ? codMatch[0] : (a.codigoPano ? String(a.codigoPano).toUpperCase().trim() : '');

      // 1) Remove automaticamente pano declarado como Maciço na tabela vetorial deste pavimento
      if (cod && macicosSet.has(cod) && !trelSet.has(cod)) {
        avisos.push(`Pano ${cod} descartado automaticamente: consta como Laje Maciça na tabela do pavimento.`);
        return;
      }

      // 2) Normaliza unidades (caso o modelo tenha deixado 354 em cm em vez de 3.54 m)
      const nVao = normalizarMedidaMetros(a.vao);
      const nLarg = normalizarMedidaMetros(a.largura);
      let vao = nVao.valor;
      let largura = nLarg.valor;
      const notasExtras = [];
      if (nVao.converteu || nLarg.converteu) {
        notasExtras.push('Unidade convertida automaticamente p/ metros');
      }

      // 3) Se direção for menor_vao, garante matematicamente vao <= largura
      if (a.direcaoVigota === 'menor_vao' && vao > 0 && largura > 0 && vao > largura + 0.01) {
        const tmp = vao; vao = largura; largura = tmp;
      }

      // 4) Normaliza descontos internos
      const descontos = (Array.isArray(a.descontos) ? a.descontos : []).map(d => ({
        tipo: d.tipo === 'macica' ? 'macica' : 'abertura',
        a: normalizarMedidaMetros(d.a).valor,
        b: normalizarMedidaMetros(d.b).valor,
        descricao: d.descricao || ''
      })).filter(d => d.a > 0 && d.b > 0);

      // 5) Injeta sobrecarga exata da tabela vetorial do PDF quando disponível p/ aquele L#
      let sc = Number(a.sobrecargaSugerida) || (tabelasPdf && tabelasPdf.sobrecargaPredominanteKn) || 2.0;
      if (cod && detalhes[cod] && detalhes[cod].sobrecargaKn > 0) {
        sc = detalhes[cod].sobrecargaKn;
      }

      limpos.push(Object.assign({}, a, {
        codigoPano: cod || a.codigoPano || '',
        vao,
        largura,
        sobrecargaSugerida: sc,
        descontos,
        observacao: [a.observacao].concat(notasExtras).filter(Boolean).join(' · ')
      }));
    });

    return Object.assign({}, dados, { ambientes: limpos, avisosGerais: avisos });
  }

  /* ---------------------------------------------------------------------
   * Prova dos 9 Matemática: compara leitura da IA com a âncora da prancha
   * ------------------------------------------------------------------- */
  function areaAmbiente(a) {
    const bruta = Math.max(0, Number(a.vao) || 0) * Math.max(0, Number(a.largura) || 0);
    const desc = (Array.isArray(a.descontos) ? a.descontos : [])
      .reduce((s, d) => s + Math.max(0, Number(d.a) || 0) * Math.max(0, Number(d.b) || 0), 0);
    return Math.max(0, bruta - desc);
  }

  function validarLeitura(dados, tabelasPdf) {
    const areaSomada = round2((dados.ambientes || []).reduce((s, a) => s + areaAmbiente(a), 0));
    const areaAlvo = (tabelasPdf && tabelasPdf.areaTrelicadaM2 > 0)
      ? tabelasPdf.areaTrelicadaM2
      : (Number(dados.areaTotalTabelaProjeto) > 0 ? round2(dados.areaTotalTabelaProjeto) : null);

    const panosAlvo = (tabelasPdf && Array.isArray(tabelasPdf.panosTrelicados) && tabelasPdf.panosTrelicados.length)
      ? tabelasPdf.panosTrelicados
      : (Array.isArray(dados.panosTrelicadosTabela) ? dados.panosTrelicadosTabela : []);

    const codsLidos = new Set();
    (dados.ambientes || []).forEach(a => {
      const texto = `${a.codigoPano || ''} ${a.nome || ''}`.toUpperCase();
      const matches = texto.match(/\bL\d{1,2}\b/g) || [];
      matches.forEach(m => codsLidos.add(m));
    });
    const panosFaltando = panosAlvo
      .map(p => String(p || '').toUpperCase().trim())
      .filter(p => /^L\d{1,2}$/.test(p) && !codsLidos.has(p));

    let erroPct = null;
    let status = 'sem_tabela';
    if (areaAlvo && areaAlvo > 0) {
      erroPct = round2((Math.abs(areaSomada - areaAlvo) / areaAlvo) * 100);
      if (erroPct <= 3.5 && !panosFaltando.length) status = 'validado';
      else if (erroPct <= 10 && panosFaltando.length <= 1) status = 'atencao';
      else status = 'divergente';
    }
    return { areaSomada, areaAlvo, erroPct, panosAlvo, panosFaltando, status };
  }

  /* ---------------------------------------------------------------------
   * Consenso Duplo: cruza 2 leituras independentes e destaca oscilações
   * ------------------------------------------------------------------- */
  function normChave(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function combinarConsenso(dadosA, dadosB, tabelasPdf) {
    const valA = validarLeitura(dadosA, tabelasPdf);
    const valB = validarLeitura(dadosB, tabelasPdf);
    // Usa como base a leitura mais próxima da tabela (quando existir tabela)
    const prim = (valB.erroPct !== null && (valA.erroPct === null || valB.erroPct < valA.erroPct)) ? dadosB : dadosA;
    const sec = prim === dadosA ? dadosB : dadosA;

    const usadosSec = new Set();
    const combinados = [];
    let concordancias = 0;
    let divergencias = 0;

    (prim.ambientes || []).forEach(a => {
      const ka = normChave(a.codigoPano || a.nome);
      const areaA = areaAmbiente(a);
      let melhorIdx = -1;
      let melhorDist = Infinity;

      (sec.ambientes || []).forEach((b, idx) => {
        if (usadosSec.has(idx)) return;
        const kb = normChave(b.codigoPano || b.nome);
        const mesmoNome = ka && kb && (ka === kb || ka.includes(kb) || kb.includes(ka));
        const dVao = Math.abs((Number(a.vao) || 0) - (Number(b.vao) || 0));
        const dLarg = Math.abs((Number(a.largura) || 0) - (Number(b.largura) || 0));
        const dSwap = Math.abs((Number(a.vao) || 0) - (Number(b.largura) || 0)) + Math.abs((Number(a.largura) || 0) - (Number(b.vao) || 0));
        const distDim = Math.min(dVao + dLarg, dSwap);
        const score = (mesmoNome ? 0 : 1.2) + distDim + Math.abs(areaA - areaAmbiente(b)) * 0.15;
        if (score < melhorDist && (mesmoNome || distDim <= 0.6)) {
          melhorDist = score;
          melhorIdx = idx;
        }
      });

      if (melhorIdx >= 0) {
        usadosSec.add(melhorIdx);
        const b = sec.ambientes[melhorIdx];
        const dVao = Math.abs((Number(a.vao) || 0) - (Number(b.vao) || 0));
        const dLarg = Math.abs((Number(a.largura) || 0) - (Number(b.largura) || 0));
        if (dVao <= 0.10 && dLarg <= 0.10) {
          concordancias++;
          combinados.push(Object.assign({}, a, {
            vao: round2(((Number(a.vao) || 0) + (Number(b.vao) || 0)) / 2),
            largura: round2(((Number(a.largura) || 0) + (Number(b.largura) || 0)) / 2),
            confianca: 'alta',
            observacao: [a.observacao, '✓ Confirmado nas 2 leituras independentes'].filter(Boolean).join(' · ')
          }));
        } else {
          divergencias++;
          combinados.push(Object.assign({}, a, {
            confianca: 'baixa',
            observacao: `⚠ Oscilou entre leituras: L1=${round2(a.vao)}×${round2(a.largura)} m vs L2=${round2(b.vao)}×${round2(b.largura)} m. Confira na planta!` +
              (a.observacao ? ' · ' + a.observacao : '')
          }));
        }
      } else {
        divergencias++;
        combinados.push(Object.assign({}, a, {
          confianca: 'baixa',
          observacao: '⚠ Apareceu em apenas 1 das 2 leituras. Confira se existe na planta.' + (a.observacao ? ' · ' + a.observacao : '')
        }));
      }
    });

    (sec.ambientes || []).forEach((b, idx) => {
      if (usadosSec.has(idx)) return;
      divergencias++;
      combinados.push(Object.assign({}, b, {
        confianca: 'baixa',
        observacao: '⚠ Detectado apenas na 2ª leitura. Confira se deve entrar.' + (b.observacao ? ' · ' + b.observacao : '')
      }));
    });

    const resultado = Object.assign({}, prim, {
      ambientes: combinados,
      avisosGerais: (prim.avisosGerais || []).concat([
        `Consenso duplo: ${concordancias} ambiente(s) confirmados em ambas as leituras, ${divergencias} com divergência para conferência.`
      ])
    });
    return resultado;
  }

  function montarPrompt(notaUsuario, contextoPdf) {
    const blocos = [PROMPT_SISTEMA];
    const tab = contextoPdf && contextoPdf.tabelas;
    if (tab && (tab.areaTrelicadaM2 || (tab.panosTrelicados && tab.panosTrelicados.length))) {
      const info = ['DADOS VETORIAIS EXATOS EXTRAÍDOS DO ARQUIVO PDF (use como âncora oficial, não contradiga):'];
      if (tab.areaTrelicadaM2) info.push(`- Área oficial total de Laje Treliçada na tabela: ${tab.areaTrelicadaM2} m²`);
      if (tab.areaMacicaM2) info.push(`- Área de Laje Maciça (NÃO incluir): ${tab.areaMacicaM2} m²`);
      if (tab.panosTrelicados && tab.panosTrelicados.length) info.push(`- Panos Treliçados oficiais: ${tab.panosTrelicados.join(', ')}`);
      if (tab.panosMacicos && tab.panosMacicos.length) info.push(`- Panos Maciços (IGNORAR): ${tab.panosMacicos.join(', ')}`);
      if (tab.alturaTrelicadaCm) info.push(`- Altura da laje treliçada: h=${tab.alturaTrelicadaCm} cm`);
      if (tab.blocoNome) info.push(`- Enchimento: ${tab.enchimentoTipo || ''} ${tab.blocoNome}`);
      if (tab.sobrecargaPredominanteKn) info.push(`- Sobrecarga predominante: ${tab.sobrecargaPredominanteKn} kN/m²`);
      blocos.push(info.join('\n'));
    }
    if (contextoPdf && contextoPdf.cotasRegiao) {
      blocos.push('TEXTOS/COTAS VETORIAIS EXATOS NA REGIÃO SELECIONADA (coordenadas x,y de 0 a 100):\n' + contextoPdf.cotasRegiao);
    }
    if (notaUsuario) {
      blocos.push('Observação adicional do usuário: ' + notaUsuario);
    }
    return blocos.join('\n\n');
  }

  async function executarUmaPassada(cfg, arquivoPreparado, textoPrompt, thinkingLevel, onStatus) {
    const avisar = msg => { if (typeof onStatus === 'function') onStatus(msg); };
    const genCfg = {
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA
    };
    if (/^gemini-3/i.test(cfg.modelo) && thinkingLevel) {
      genCfg.thinkingConfig = { thinkingLevel };
    }
    const body = {
      contents: [{
        role: 'user',
        parts: [
          { text: textoPrompt },
          { inline_data: { mime_type: arquivoPreparado.mimeType, data: arquivoPreparado.base64 } }
        ]
      }],
      generationConfig: genCfg
    };

    let payload = null;
    let ultimoErro = null;
    let modeloUsado = cfg.modelo;

    const atrasos = [0, 2000 + Math.random() * 1000, 4500 + Math.random() * 2000];
    for (let tent = 0; tent < atrasos.length; tent++) {
      try {
        if (tent > 0) {
          avisar(`Modelo ${cfg.modelo} com pico de demanda. Tentativa ${tent + 1}/${atrasos.length}…`);
          await esperar(atrasos[tent]);
        }
        payload = await chamarModelo(cfg.apiKey, cfg.modelo, body);
        break;
      } catch (err) {
        ultimoErro = err;
        // Se um modelo mais antigo não aceitar thinkingConfig, tenta sem thinkingConfig
        if (err.status === 400 && genCfg.thinkingConfig && /thinking/i.test(err.message || '')) {
          delete genCfg.thinkingConfig;
          continue;
        }
        if (err.tipo !== 'lotado') break;
      }
    }

    if (!payload && ultimoErro && (ultimoErro.tipo === 'lotado' || ultimoErro.tipo === 'indisponivel')) {
      avisar('Buscando outro modelo Gemini disponível na sua conta…');
      const disp = await listarModelosDisponiveis(cfg.apiKey).catch(() => []);
      const alternativos = disp.filter(m => m !== cfg.modelo).slice(0, 3);
      for (const alt of alternativos) {
        try {
          avisar(`Tentando modelo alternativo (${alt})…`);
          const bodyAlt = JSON.parse(JSON.stringify(body));
          if (!/^gemini-3/i.test(alt)) delete bodyAlt.generationConfig.thinkingConfig;
          payload = await chamarModelo(cfg.apiKey, alt, bodyAlt);
          modeloUsado = alt;
          if (ultimoErro.tipo === 'indisponivel') setConfig(cfg.apiKey, alt);
          break;
        } catch (err) {
          ultimoErro = err;
        }
      }
    }

    if (!payload) {
      if (ultimoErro && ultimoErro.tipo === 'rede') throw new Error(ultimoErro.message);
      const detalhe = (ultimoErro && ultimoErro.message) || 'Falha desconhecida';
      if (ultimoErro && ultimoErro.tipo === 'lotado') {
        throw new Error('Os servidores do Google Gemini estão com pico de demanda agora. Aguarde ~15 segundos e clique em "✨ Reler medidas com IA" (ou use o Medidor por Clique). (' + detalhe + ')');
      }
      throw new Error('API Gemini recusou a chamada: ' + detalhe);
    }

    const dados = extrairJsonDaResposta(payload);
    dados._modeloUsado = modeloUsado;
    return dados;
  }

  async function extrairAmbientes(arquivoPreparado, opcoesOuNota, onStatusLegado) {
    const cfg = getConfig();
    if (!cfg.apiKey) {
      throw new Error('Configure sua chave da API Gemini em Config. → Leitura de projeto com IA.');
    }

    const opts = (typeof opcoesOuNota === 'object' && opcoesOuNota !== null)
      ? opcoesOuNota
      : { notaUsuario: opcoesOuNota || '', modo: 'tecnica', onStatus: onStatusLegado };

    const modo = opts.modo || 'tecnica'; // 'rapido' | 'tecnica' | 'consenso'
    const notaUsuario = opts.notaUsuario || '';
    const onStatus = opts.onStatus || onStatusLegado;
    const avisar = msg => { if (typeof onStatus === 'function') onStatus(msg); };
    const contextoPdf = opts.contextoPdf || (arquivoPreparado.tabelasPdf ? { tabelas: arquivoPreparado.tabelasPdf, cotasRegiao: '' } : null);
    const tabelasPdf = contextoPdf ? contextoPdf.tabelas : null;

    const chaveCache = hashTexto(`${arquivoPreparado.base64}|${notaUsuario}|${modo}|${contextoPdf ? contextoPdf.cotasRegiao || '' : ''}`);
    if (!opts.ignorarCache) {
      const emCache = cacheBuscar(chaveCache);
      if (emCache) {
        avisar('Planta já lida antes: usando resultado salvo (sem gastar cota da IA).');
        return Object.assign({}, emCache, { _doCache: true });
      }
    }

    const promptBase = montarPrompt(notaUsuario, contextoPdf);
    const thinking = modo === 'rapido' ? 'LOW' : 'MEDIUM';

    avisar(modo === 'consenso'
      ? 'Consenso Duplo (1/2): lendo planta e extraindo medidas…'
      : 'Lendo cotas, ambientes e tabelas do projeto com IA…');

    let melhor = sanitizarAmbientes(await executarUmaPassada(cfg, arquivoPreparado, promptBase, thinking, avisar), tabelasPdf);
    let val = validarLeitura(melhor, tabelasPdf);

    // Auto-correção matemática (Prova dos 9) nos modos Técnica e Consenso
    if (modo !== 'rapido' && val.areaAlvo && (val.erroPct > 3.5 || val.panosFaltando.length > 0)) {
      avisar(`Prova dos 9 detectou desvio (${val.areaSomada} m² vs tabela ${val.areaAlvo} m²). Executando 2ª passada corretiva…`);
      const promptCorrecao = [
        promptBase,
        'AUDITORIA MATEMÁTICA DA SUA 1ª LEITURA DETECTOU DIVERGÊNCIA:',
        `- Sua 1ª leitura somou ${val.areaSomada} m², mas a tabela oficial informa ${val.areaAlvo} m² (desvio de ${val.erroPct}%).`,
        val.panosFaltando.length ? `- Panos treliçados da tabela que ficaram FALTANDO: ${val.panosFaltando.join(', ')}.` : '',
        '- Sua 1ª leitura foi: ' + JSON.stringify(melhor.ambientes.map(a => ({ codigoPano: a.codigoPano, nome: a.nome, memoriaMedida: a.memoriaMedida, vao: a.vao, largura: a.largura }))),
        'CORRIJA os erros (use exatamente as cotas ↔H e ↕V do Mapa Espacial, descontando espessura das vigas, dividindo panos em L e incluindo faixas estreitas) e devolva o JSON corrigido completo.'
      ].filter(Boolean).join('\n');

      try {
        const corrigida = sanitizarAmbientes(await executarUmaPassada(cfg, arquivoPreparado, promptCorrecao, 'MEDIUM', avisar), tabelasPdf);
        const valCorr = validarLeitura(corrigida, tabelasPdf);
        const melhorouErro = valCorr.erroPct !== null && (val.erroPct === null || valCorr.erroPct < val.erroPct);
        const melhorouPanos = valCorr.panosFaltando.length < val.panosFaltando.length;
        if (melhorouErro || melhorouPanos) {
          corrigida._autoCorrigido = true;
          melhor = corrigida;
          val = valCorr;
        }
      } catch (e) {
        // mantém a 1ª passada se a corretiva falhar
      }
    }

    // Consenso Duplo: 2ª leitura independente para detectar oscilações por ambiente
    if (modo === 'consenso') {
      avisar('Consenso Duplo (2/2): rodando 2ª leitura independente para cruzar medidas…');
      try {
        const segunda = sanitizarAmbientes(await executarUmaPassada(cfg, arquivoPreparado, promptBase, 'MEDIUM', avisar), tabelasPdf);
        melhor = sanitizarAmbientes(combinarConsenso(melhor, segunda, tabelasPdf), tabelasPdf);
        melhor._modo = 'consenso';
        val = validarLeitura(melhor, tabelasPdf);
      } catch (e) {
        melhor.avisosGerais = (melhor.avisosGerais || []).concat(['2ª leitura do consenso falhou; exibindo 1ª leitura validada.']);
      }
    }

    melhor._validacao = val;
    melhor._modo = modo;
    cacheGravar(chaveCache, melhor);
    return melhor;
  }

  const IA = {
    MODELO_PADRAO,
    getConfig,
    setConfig,
    prepararArquivo,
    extrairAmbientes,
    sanitizarAmbientes,
    validarLeitura,
    combinarConsenso,
    listarModelosDisponiveis,
    limparCache
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = IA;
  else root.IA = IA;
})(typeof window !== 'undefined' ? window : globalThis);
