/* =========================================================================
 * Motor de cálculo do Orçador de Lajes (puro, sem DOM).
 * Funciona no navegador (window.Calc) e no Node (module.exports) para testes.
 * ========================================================================= */
(function (root) {
  'use strict';

  const EPS = 1e-9;

  function ceilTo(x, step) {
    if (!step || step <= 0) return x;
    return Math.ceil(x / step - EPS) * step;
  }
  function round(x, d) {
    const f = Math.pow(10, d || 0);
    return Math.round((x + EPS) * f) / f;
  }
  function n(v, fallback) {
    const x = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(x) ? x : (fallback === undefined ? 0 : fallback);
  }

  /* ---------------------------------------------------------------------
   * Contexto: custos derivados a partir dos insumos e parâmetros
   * ------------------------------------------------------------------- */
  function preparar(db) {
    const p = db.params;
    const custoInsumo = {};
    (db.insumos || []).forEach(i => { custoInsumo[i.id] = n(i.custo); });
    const custo = id => n(custoInsumo[id]);

    const custoConcretoM3 =
      (n(p.cimentoKgM3) / Math.max(n(p.kgPorSaco, 50), EPS)) * custo('cimento') +
      n(p.areiaM3M3) * custo('areia') +
      n(p.britaM3M3) * custo('brita');

    const volSapataM = (n(p.sapataLarguraCm) / 100) * (n(p.sapataAlturaCm) / 100); // m³ por metro de vigota
    const fCorte = 1 + n(p.perdaCortePct) / 100;
    const fConc = 1 + n(p.perdaConcretoPct) / 100;
    const barra = Math.max(n(p.comprimentoBarraM, 12), EPS);

    const trelicas = {};
    (db.trelicas || []).forEach(t => { trelicas[t.id] = t; });
    const enchimentos = {};
    (db.enchimentos || []).forEach(e => { enchimentos[e.id] = e; });

    function custoTrelicaM(trelicaId) {
      const t = trelicas[trelicaId];
      if (!t) return 0;
      return (custo(t.insumoId) / barra) * fCorte;
    }
    function custoVigotaM(trelicaId, acoKgM) {
      return custoTrelicaM(trelicaId) +
        n(acoKgM) * custo('aco') * fCorte +
        volSapataM * custoConcretoM3 * fConc +
        n(p.maoObraRsM);
    }
    function pesoVigotaM(trelicaId, acoKgM) {
      const t = trelicas[trelicaId];
      return volSapataM * 2500 + (t ? n(t.kgM) : 0) + n(acoKgM);
    }

    return { db, p, custo, custoConcretoM3, volSapataM, trelicas, enchimentos,
             custoTrelicaM, custoVigotaM, pesoVigotaM };
  }

  /* ---------------------------------------------------------------------
   * Escolha da treliça pela tabela de vãos (menor custo que atenda)
   * ------------------------------------------------------------------- */
  function escolherTrelica(ctx, enchimentoId, sobrecarga, vao) {
    const candidatos = (ctx.db.vaos || []).filter(v =>
      v.enchimentoId === enchimentoId &&
      n(v.sobrecarga) >= n(sobrecarga) - EPS &&
      n(v.vaoMax) >= n(vao) - EPS &&
      ctx.trelicas[v.trelicaId]);
    if (!candidatos.length) return null;
    let melhor = null;
    candidatos.forEach(v => {
      const c = ctx.custoVigotaM(v.trelicaId, v.acoKgM);
      if (!melhor || c < melhor.custoM - EPS ||
          (Math.abs(c - melhor.custoM) <= EPS && (n(v.sobrecarga) < n(melhor.linha.sobrecarga) - EPS ||
            (Math.abs(n(v.sobrecarga) - n(melhor.linha.sobrecarga)) <= EPS && n(v.vaoMax) < n(melhor.linha.vaoMax))))) {
        melhor = { linha: v, trelica: ctx.trelicas[v.trelicaId], custoM: c };
      }
    });
    return melhor;
  }

  /* ---------------------------------------------------------------------
   * Cálculo de um ambiente retangular
   * ------------------------------------------------------------------- */
  function calcAmbiente(ctx, amb) {
    const p = ctx.p;
    const avisos = [];
    const L = n(amb.vao);
    const B = n(amb.largura);
    const ench = ctx.enchimentos[amb.enchimentoId];
    const res = {
      id: amb.id, nome: amb.nome || 'Ambiente', valido: false, avisos,
      vao: L, largura: B, sobrecarga: n(amb.sobrecarga),
      areaBruta: 0, areaAberturas: 0, areaMacica: 0, areaLiquida: 0,
      comp: 0, nVig: 0, linhas: 0, enchimentoId: amb.enchimentoId, enchimentoNome: ench ? ench.nome : '',
      enchQtd: 0, enchUnidade: '', vigotas: [], metrosVigota: 0,
      escoras: 0, capaM3: 0, custoVigotas: 0, custoEnch: 0, pesoKg: 0, pesoEnchKg: 0,
      trelica: null, armadura: '', alturaLajeCm: 0
    };
    if (L <= 0 || B <= 0) { avisos.push('Informe vão e largura.'); return res; }
    if (!ench) { avisos.push('Selecione o enchimento.'); return res; }

    const apoioCm = amb.apoioCm === null || amb.apoioCm === undefined || amb.apoioCm === ''
      ? n(p.apoioCm) : n(amb.apoioCm);
    const apoio = apoioCm / 100;
    const i = n(ench.intereixoCm) / 100;
    if (i <= 0) { avisos.push('Intereixo inválido no enchimento.'); return res; }

    // Áreas
    const Lbase = p.areaIncluiApoio ? L + 2 * apoio : L;
    res.areaBruta = Lbase * B;
    (amb.descontos || []).forEach(d => {
      const a = Math.max(0, n(d.a)) * Math.max(0, n(d.b));
      if (d.tipo === 'macica') res.areaMacica += a; else res.areaAberturas += a;
    });
    const descTotal = res.areaAberturas + res.areaMacica;
    if (descTotal > res.areaBruta + EPS) avisos.push('Descontos maiores que a área do ambiente.');
    res.areaLiquida = Math.max(0, res.areaBruta - descTotal);

    // Vigotas
    res.comp = round(ceilTo(L + 2 * apoio, n(p.arredondamentoCm, 5) / 100), 2);
    const largEnch = n(ench.larguraCm) / 100;
    const largVig = n(p.sapataLarguraCm) / 100;
    switch (p.modoBorda) {
      case 'enchimento': // começa e termina com enchimento: E V E V ... E
        res.nVig = Math.max(1, Math.ceil((B - largEnch) / i - EPS));
        res.linhas = res.nVig + 1;
        break;
      case 'vigota': // começa e termina com vigota: V E V ... V
        res.nVig = Math.max(2, Math.ceil((B - largVig) / i - EPS) + 1);
        res.linhas = res.nVig - 1;
        break;
      default: // 'simples': nº vigotas = largura / intereixo
        res.nVig = Math.max(1, Math.ceil(B / i - EPS));
        res.linhas = res.nVig;
    }

    // Treliça
    const esc = escolherTrelica(ctx, ench.id, amb.sobrecarga, L);
    res.alturaLajeCm = n(ench.alturaCm) + n(p.capaCm);
    if (!esc) {
      avisos.push(`Vão de ${round(L, 2)} m fora da tabela de vãos para ${ench.nome} / sobrecarga ${amb.sobrecarga} kN/m². Consulte o engenheiro.`);
    } else {
      res.trelica = esc.trelica;
      res.armadura = esc.linha.armadura || '';
      res.acoKgM = n(esc.linha.acoKgM);
      res.custoM = esc.custoM;
    }

    // Lista de vigotas (principal + ajustes manuais)
    const mapa = {};
    const add = (comp, qtd) => {
      comp = round(n(comp), 2);
      qtd = Math.round(n(qtd));
      if (comp <= 0 || !qtd) return;
      mapa[comp] = (mapa[comp] || 0) + qtd;
    };
    add(res.comp, res.nVig);
    (amb.vigotasExtra || []).forEach(v => add(v.comp, v.qtd));
    let erroAjusteVigota = false;
    Object.keys(mapa).map(Number).sort((a, b) => b - a).forEach(comp => {
      const qtd = mapa[comp];
      if (qtd < 0) {
        erroAjusteVigota = true;
        avisos.push(`Ajuste deixou quantidade negativa (${qtd}) para vigotas de ${comp} m.`);
      }
      if (qtd > 0) {
        res.vigotas.push({
          comp, qtd,
          trelicaId: res.trelica ? res.trelica.id : null,
          codigo: res.trelica ? res.trelica.codigo : '—',
          armadura: res.armadura, acoKgM: res.acoKgM || 0
        });
        res.metrosVigota += comp * qtd;
      }
    });
    if (!res.vigotas.length) {
      avisos.push('Nenhuma vigota restante após os ajustes manuais.');
    }

    // Enchimento
    let bruto, densidade; // densidade = unidades por m² (para descontos)
    if (ench.tipo === 'eps') {
      res.enchUnidade = 'm';
      bruto = res.linhas * L;
      densidade = 1 / i;
    } else {
      res.enchUnidade = 'un';
      const c = n(ench.comprimentoCm, 20) / 100;
      bruto = res.linhas * Math.ceil(L / c - EPS);
      densidade = 1 / (i * c);
    }
    const liquido = Math.max(0, bruto - descTotal * densidade);
    res.enchQtd = Math.ceil(liquido * (1 + n(ench.perdaPct) / 100) - EPS);

    // Escoramento e capa (informativos)
    const eL = n(p.escoraEspLinhasM, 1), eB = n(p.escoraEspNaLinhaM, 1);
    const linhasEsc = eL > 0 ? Math.max(0, Math.ceil(L / eL - EPS) - 1) : 0;
    const porLinha = eB > 0 ? Math.ceil(B / eB - EPS) + 1 : 0;
    res.escoras = linhasEsc * porLinha;
    res.linhasEscora = linhasEsc;
    res.capaM3 = res.areaLiquida * n(ench.consumoCapaM3M2);

    // Custos
    if (res.trelica) {
      res.custoVigotas = res.metrosVigota * res.custoM;
      res.pesoKg = res.metrosVigota * ctx.pesoVigotaM(res.trelica.id, res.acoKgM);
    }
    res.custoEnch = res.enchQtd * ctx.custo(ench.insumoId);
    res.pesoEnchKg = res.enchQtd * n(ench.pesoKg);
    res.valido = !!res.trelica && res.vigotas.length > 0 && !erroAjusteVigota && descTotal <= res.areaBruta + EPS;
    return res;
  }

  /* ---------------------------------------------------------------------
   * Preço e margem
   * ------------------------------------------------------------------- */
  function fatorPreco(p, margemPct) {
    return 1 - (n(p.impostosPct) + n(p.comissaoPct) + n(margemPct)) / 100;
  }
  function precoPara(p, custoDireto, margemPct) {
    const f = fatorPreco(p, margemPct);
    return f > EPS ? custoDireto / f : Infinity;
  }
  function margemDe(p, preco, custoDireto) {
    if (!(preco > 0)) return null;
    const liquido = preco * (1 - (n(p.impostosPct) + n(p.comissaoPct)) / 100);
    return ((liquido - custoDireto) / preco) * 100;
  }
  function semaforo(p, margemPct) {
    if (margemPct === null || margemPct === undefined) return 'cinza';
    if (margemPct >= n(p.margemAlvoPct) - 0.05) return 'verde';
    if (margemPct >= n(p.margemMinimaPct) - 0.05) return 'amarelo';
    return 'vermelho';
  }
  function calcFretePorViagem(db, km) {
    const p = db.params;
    km = n(km);
    if (km <= 0) return { valorViagem: 0, regra: 'Sem distância informada' };
    if (p.freteModo === 'faixas' && Array.isArray(db.faixasFrete) && db.faixasFrete.length) {
      const ordenadas = db.faixasFrete.slice().sort((a, b) => n(a.ateKm) - n(b.ateKm));
      const faixa = ordenadas.find(f => n(f.ateKm) >= km - EPS);
      if (faixa) {
        return {
          valorViagem: n(faixa.valorViagem),
          regra: `Faixa até ${faixa.ateKm} km${faixa.descricao ? ' (' + faixa.descricao + ')' : ''}`
        };
      }
    }
    const dist = p.freteIdaVolta ? 2 * km : km;
    const bruto = n(p.freteTaxaSaida) + dist * n(p.freteRsKm);
    const valorViagem = Math.max(n(p.freteMinimo), bruto);
    return {
      valorViagem: round(valorViagem, 2),
      regra: bruto < n(p.freteMinimo)
        ? `Frete mínimo (${km} km)`
        : `${p.freteIdaVolta ? 'Ida/volta (' + round(dist, 1) + ' km)' : km + ' km'} × R$ ${n(p.freteRsKm).toFixed(2)}` +
          (n(p.freteTaxaSaida) > 0 ? ` + saída R$ ${n(p.freteTaxaSaida).toFixed(2)}` : '')
    };
  }

  function calcFrete(pOuDb, km) {
    const db = pOuDb && pOuDb.params ? pOuDb : { params: pOuDb || {}, faixasFrete: [] };
    return calcFretePorViagem(db, km).valorViagem;
  }

  function calcFreteOrcamento(db, orc, pesoCargaKg) {
    const p = db.params;
    const cap = Math.max(n(p.caminhaoCapacidadeKg, 8000), 1);
    const viagensSugeridas = pesoCargaKg > 0 ? Math.max(1, Math.ceil(pesoCargaKg / cap - EPS)) : 1;

    if (orc.retiraNaFabrica) {
      return {
        retira: true, km: 0, viagensSugeridas, viagens: 0,
        valorViagem: 0, adicionalMunck: 0, calculado: 0, final: 0,
        manual: false, regra: 'Cliente retira na fábrica'
      };
    }

    const viagens = n(orc.viagensManual) > 0 ? Math.max(1, Math.round(n(orc.viagensManual))) : viagensSugeridas;
    const base = calcFretePorViagem(db, orc.distanciaKm);
    const adicionalMunck = orc.usarMunck ? n(p.taxaMunckPadrao) * viagens : 0;
    const calculado = base.valorViagem > 0 ? round(base.valorViagem * viagens + adicionalMunck, 2) : round(adicionalMunck, 2);
    const temManual = orc.freteManual !== null && orc.freteManual !== undefined && orc.freteManual !== '';
    const final = temManual ? Math.max(0, n(orc.freteManual)) : calculado;

    return {
      retira: false,
      km: n(orc.distanciaKm),
      viagensSugeridas,
      viagens,
      valorViagem: base.valorViagem,
      adicionalMunck,
      calculado,
      final,
      manual: temManual,
      regra: temManual ? 'Valor de frete informado manualmente' : base.regra
    };
  }

  /* ---------------------------------------------------------------------
   * Cálculo completo de um orçamento
   * ------------------------------------------------------------------- */
  function calcOrcamento(db, orc) {
    const ctx = preparar(db);
    const p = ctx.p;
    const ambientes = (orc.ambientes || []).map(a => calcAmbiente(ctx, a));
    const r = {
      ambientes, avisos: [],
      areaBruta: 0, areaLiquida: 0, metrosVigota: 0, escoras: 0, capaM3: 0,
      pesoKg: 0, pesoEnchKg: 0, pesoCargaKg: 0, maiorVigotaM: 0,
      custoVigotas: 0, custoEnch: 0, custoFixo: 0, frete: 0, freteInfo: null, custoDireto: 0,
      precoTabela: 0, vigotas: [], enchimentos: [], calculadoEm: new Date().toISOString()
    };
    const vig = {}, ench = {};
    ambientes.forEach(a => {
      r.areaBruta += a.areaBruta;
      r.areaLiquida += a.areaLiquida;
      r.metrosVigota += a.metrosVigota;
      r.escoras += a.escoras;
      r.capaM3 += a.capaM3;
      r.pesoKg += a.pesoKg;
      r.pesoEnchKg += a.pesoEnchKg;
      r.custoVigotas += a.custoVigotas;
      r.custoEnch += a.custoEnch;
      a.avisos.forEach(m => r.avisos.push(`${a.nome}: ${m}`));
      a.vigotas.forEach(v => {
        if (v.comp > r.maiorVigotaM) r.maiorVigotaM = v.comp;
        const k = `${v.codigo}|${v.armadura}|${v.comp}`;
        if (!vig[k]) vig[k] = { codigo: v.codigo, armadura: v.armadura, comp: v.comp, qtd: 0 };
        vig[k].qtd += v.qtd;
      });
      const e = ctx.enchimentos[a.enchimentoId];
      if (e && a.enchQtd > 0) {
        if (!ench[e.id]) ench[e.id] = { id: e.id, nome: e.nome, unidade: a.enchUnidade, qtd: 0 };
        ench[e.id].qtd += a.enchQtd;
      }
      if (e) r.precoTabela += a.areaLiquida * n(e.precoTabelaM2);
    });
    r.pesoCargaKg = r.pesoKg + r.pesoEnchKg;
    r.vigotas = Object.values(vig).sort((a, b) =>
      a.codigo.localeCompare(b.codigo) || b.comp - a.comp);
    r.enchimentos = Object.values(ench);
    r.custoFixo = r.areaLiquida * n(p.custoFixoRsM2);
    r.freteInfo = calcFreteOrcamento(db, orc, r.pesoCargaKg);
    r.frete = r.freteInfo.final;
    r.custoDireto = r.custoVigotas + r.custoEnch + r.custoFixo + r.frete;

    if (!orc.retiraNaFabrica && n(p.caminhaoCompMaxM) > 0 && r.maiorVigotaM > n(p.caminhaoCompMaxM) + EPS) {
      r.avisos.push(`Maior vigota (${round(r.maiorVigotaM, 2)} m) excede o comprimento padrão do caminhão (${p.caminhaoCompMaxM} m).`);
    }

    r.precoSugerido = Math.ceil(precoPara(p, r.custoDireto, p.margemAlvoPct));
    r.precoMinimo = Math.ceil(precoPara(p, r.custoDireto, p.margemMinimaPct));
    if (!Number.isFinite(r.precoSugerido) || !Number.isFinite(r.precoMinimo)) {
      r.avisos.push('Soma de impostos, comissão e margem não pode chegar a 100%. Revise em Config.');
    }
    const manual = n(orc.precoManual, 0);
    r.precoFinal = manual > 0
      ? manual
      : round(r.precoSugerido * (1 - n(orc.descontoPct) / 100), 2);
    r.margemPct = margemDe(p, r.precoFinal, r.custoDireto);
    r.margemTabelaPct = margemDe(p, r.precoTabela, r.custoDireto);
    r.semaforo = semaforo(p, r.margemPct);
    r.precoM2 = r.areaLiquida > 0 ? r.precoFinal / r.areaLiquida : 0;
    r.valido = ambientes.length > 0 && ambientes.every(a => a.valido);
    if (!ambientes.length) r.avisos.push('Adicione pelo menos um ambiente.');
    if (r.precoFinal > 0 && r.precoFinal < r.precoMinimo) r.avisos.push('Preço final abaixo do preço mínimo (margem mínima).');
    return r;
  }

  /* ---------------------------------------------------------------------
   * Análise da tabela de preço (ambiente de referência por enchimento)
   * ------------------------------------------------------------------- */
  function analisarTabela(db) {
    const p = db.params;
    return (db.enchimentos || []).map(e => {
      const orc = {
        ambientes: [{ id: 'ref', nome: 'Referência', vao: n(p.refVaoM, 4), largura: n(p.refLarguraM, 4),
                      enchimentoId: e.id, sobrecarga: n(p.refSobrecarga, 2), descontos: [], vigotasExtra: [] }],
        distanciaKm: 0
      };
      const c = calcOrcamento(db, orc);
      const a = c.areaLiquida || 1;
      const custoM2 = c.custoDireto / a;
      const minM2 = c.precoMinimo / a;
      const sugM2 = c.precoSugerido / a;
      const tab = n(e.precoTabelaM2);
      const margem = tab > 0 ? margemDe(p, tab * a, c.custoDireto) : null;
      return { enchimento: e, valido: c.valido, custoM2, minM2, sugM2, precoTabelaM2: tab,
               margemPct: margem, semaforo: semaforo(p, margem), avisos: c.avisos };
    });
  }

  /* ---------------------------------------------------------------------
   * Insumos que variaram além do limiar desde a última revisão de preços
   * ------------------------------------------------------------------- */
  function alertasReajuste(db) {
    const lim = n(db.params.limiarReajustePct, 5);
    return (db.insumos || [])
      .filter(i => n(i.custoRevisao) > 0)
      .map(i => ({ insumo: i, variacaoPct: (n(i.custo) / n(i.custoRevisao) - 1) * 100 }))
      .filter(x => Math.abs(x.variacaoPct) >= lim - EPS)
      .sort((a, b) => Math.abs(b.variacaoPct) - Math.abs(a.variacaoPct));
  }

  const Calc = { preparar, escolherTrelica, calcAmbiente, calcOrcamento, analisarTabela,
                 alertasReajuste, margemDe, precoPara, semaforo, calcFrete, calcFretePorViagem,
                 calcFreteOrcamento, ceilTo, round };
  if (typeof module !== 'undefined' && module.exports) module.exports = Calc;
  else root.Calc = Calc;
})(typeof window !== 'undefined' ? window : globalThis);
