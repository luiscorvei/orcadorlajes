/* =========================================================================
 * Otimizador de Corte Unidimensional (1D Cutting Stock Problem) para Treliças.
 * Algoritmo: First-Fit Decreasing (FFD) + Best-Fit + refinamento por troca 2-opt
 * entre barras (minimiza nº de barras comerciais de 12 m e maximiza pontas úteis),
 * agrupando barras idênticas em padrões claros para o operador da serra.
 * ========================================================================= */
(function (root) {
  'use strict';

  const EPS = 1e-6;

  function round(x, d) {
    const f = Math.pow(10, d || 2);
    return Math.round((x + 1e-9) * f) / f;
  }

  /**
   * Resolve 1D Cutting Stock para uma lista de comprimentos [c1, c2, ...]
   * em barras de comprimento `compBarra` (ex.: 12 m), considerando folga de corte `kerf` (ex.: 0.005 m).
   */
  function otimizarGrupo(pecas, compBarra, kerf, pontaUtilMin) {
    const barra = Math.max(1, Number(compBarra) || 12);
    const k = Math.max(0, Number(kerf) || 0);
    const minUtil = Math.max(0.5, Number(pontaUtilMin) || 1.0);

    const ordenadas = pecas
      .map(x => round(Number(x), 2))
      .filter(x => x > 0)
      .sort((a, b) => b - a);

    const excedentes = ordenadas.filter(x => x > barra + EPS);
    const validas = ordenadas.filter(x => x <= barra + EPS);

    // 1) Best-Fit Decreasing (BFD): coloca cada peça na barra onde deixa o menor espaço restante
    // (ou abre barra nova), produzindo cortes ainda mais apertados que FFD puro.
    const barras = []; // { cortes: number[], usado: number }
    const custoCorte = (b, peca) => b.usado + peca + (b.cortes.length > 0 ? k : 0);

    validas.forEach(peca => {
      let melhorIdx = -1;
      let menorSobra = Infinity;
      for (let i = 0; i < barras.length; i++) {
        const novoUsado = custoCorte(barras[i], peca);
        if (novoUsado <= barra + EPS) {
          const sobra = barra - novoUsado;
          if (sobra < menorSobra - EPS) {
            menorSobra = sobra;
            melhorIdx = i;
          }
        }
      }
      if (melhorIdx >= 0) {
        barras[melhorIdx].usado = round(custoCorte(barras[melhorIdx], peca), 4);
        barras[melhorIdx].cortes.push(peca);
      } else {
        barras.push({ cortes: [peca], usado: peca });
      }
    });

    // 2) Refinamento local (tenta esvaziar a barra menos cheia redistribuindo ou trocando pares)
    let melhorou = true;
    let iter = 0;
    while (melhorou && barras.length > 1 && iter < 40) {
      melhorou = false;
      iter++;
      // Ordena da mais vazia para a mais cheia
      barras.sort((a, b) => a.usado - b.usado);
      const alvo = barras[0];

      // Tenta trocar 1 peça da barra alvo com 1 peça maior de outra barra para consolidar pontas úteis
      for (let i = 1; i < barras.length && !melhorou; i++) {
        const outra = barras[i];
        for (let ia = 0; ia < alvo.cortes.length && !melhorou; ia++) {
          for (let ib = 0; ib < outra.cortes.length && !melhorou; ib++) {
            const pa = alvo.cortes[ia];
            const pb = outra.cortes[ib];
            if (Math.abs(pa - pb) < EPS) continue;
            const novoAlvo = alvo.usado - pa + pb;
            const novoOutra = outra.usado - pb + pa;
            if (novoAlvo <= barra + EPS && novoOutra <= barra + EPS) {
              // Aceita troca se aumentar a soma dos quadrados dos usos (concentra sobra numa única ponta útil!)
              const antes = alvo.usado * alvo.usado + outra.usado * outra.usado;
              const depois = novoAlvo * novoAlvo + novoOutra * novoOutra;
              if (depois > antes + 0.02) {
                alvo.cortes[ia] = pb;
                outra.cortes[ib] = pa;
                alvo.usado = round(novoAlvo, 4);
                outra.usado = round(novoOutra, 4);
                melhorou = true;
              }
            }
          }
        }
      }
    }

    // 3) Agrupa barras idênticas em padrões repetíveis (facilita muito a vida do operador da serra)
    const mapa = {};
    let totalMetrosPecas = 0;
    let totalSobra = 0;
    let totalPontaUtil = 0;
    let totalSucata = 0;

    barras.forEach(b => {
      b.cortes.sort((a, b2) => b2 - a);
      const somaPecas = round(b.cortes.reduce((s, x) => s + x, 0), 2);
      const sobra = Math.max(0, round(barra - b.usado, 2));
      totalMetrosPecas += somaPecas;
      totalSobra += sobra;
      if (sobra >= minUtil - EPS) totalPontaUtil += sobra;
      else totalSucata += sobra;

      const chave = b.cortes.map(x => x.toFixed(2)).join('+');
      if (!mapa[chave]) {
        mapa[chave] = { cortes: b.cortes.slice(), qtdBarras: 0, usado: round(b.usado, 2), sobra, pontaUtil: sobra >= minUtil - EPS };
      }
      mapa[chave].qtdBarras++;
    });

    const padroes = Object.values(mapa).sort((a, b) => b.qtdBarras - a.qtdBarras || a.sobra - b.sobra);
    const totalBarras = barras.length;
    const totalMetrosComprados = round(totalBarras * barra, 2);
    const aproveitamentoPct = totalMetrosComprados > 0 ? round((totalMetrosPecas / totalMetrosComprados) * 100, 1) : 0;
    const perdaSucataPct = totalMetrosComprados > 0 ? round((totalSucata / totalMetrosComprados) * 100, 1) : 0;

    return {
      compBarra: barra,
      totalPecas: validas.length,
      totalBarras,
      totalMetrosPecas: round(totalMetrosPecas, 2),
      totalMetrosComprados,
      totalSobra: round(totalSobra, 2),
      totalPontaUtil: round(totalPontaUtil, 2),
      totalSucata: round(totalSucata, 2),
      aproveitamentoPct,
      perdaSucataPct,
      padroes,
      excedentes
    };
  }

  /**
   * Recebe a lista consolidada `c.vigotas` de um orçamento e gera o plano de corte por tipo de treliça.
   */
  function gerarPlanoOrcamento(vigotas, compBarra, kerf, pontaUtilMin) {
    const porTrelica = {};
    (vigotas || []).forEach(v => {
      const cod = v.codigo || 'Treliça';
      if (!porTrelica[cod]) porTrelica[cod] = [];
      for (let i = 0; i < (v.qtd || 0); i++) porTrelica[cod].push(v.comp);
    });
    return Object.keys(porTrelica).sort().map(codigo => Object.assign(
      { codigo },
      otimizarGrupo(porTrelica[codigo], compBarra, kerf, pontaUtilMin)
    ));
  }

  const Corte = { otimizarGrupo, gerarPlanoOrcamento };
  if (typeof module !== 'undefined' && module.exports) module.exports = Corte;
  else root.Corte = Corte;
})(typeof window !== 'undefined' ? window : globalThis);
