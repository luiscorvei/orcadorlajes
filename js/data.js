/* =========================================================================
 * Dados padrão, persistência (localStorage) e backup.
 * ATENÇÃO: todos os valores técnicos e de custo abaixo são EXEMPLOS.
 * Substitua pela tabela de vãos e custos reais da fábrica antes de usar.
 * ========================================================================= */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'orcador_lajes_v1';
  const VERSAO = 2;

  function hoje() { return new Date().toISOString().slice(0, 10); }
  function uid(prefixo) {
    return (prefixo || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function padrao() {
    const d = hoje();
    const ins = (id, nome, unidade, custo) => ({ id, nome, unidade, custo, atualizadoEm: d, custoRevisao: custo });
    return {
      versao: VERSAO,
      seq: 1,
      params: {
        // Fábrica (aparece na proposta e é a origem do frete)
        fabricaNome: 'Lajes Independência',
        fabricaTelefone: '(41) 00000-0000',
        fabricaEndereco: 'Rua Pedro Chempeck, 309 - Barigui',
        fabricaCidade: 'Araucária - PR',
        fabricaCep: '83707-460',
        fabricaLat: -25.5280,
        fabricaLon: -49.3525,
        fabricaDoc: 'CNPJ 00.000.000/0001-00',
        // Cálculo
        capaCm: 4,
        apoioCm: 5,
        arredondamentoCm: 5,
        modoBorda: 'simples',
        areaIncluiApoio: false,
        // Produção da vigota
        comprimentoBarraM: 12,
        perdaCortePct: 3,
        sapataLarguraCm: 12,
        sapataAlturaCm: 3,
        perdaConcretoPct: 5,
        cimentoKgM3: 350,
        kgPorSaco: 50,
        areiaM3M3: 0.75,
        britaM3M3: 0.85,
        maoObraRsM: 1.5,
        custoFixoRsM2: 5,
        // Comercial
        impostosPct: 8,
        comissaoPct: 0,
        margemAlvoPct: 25,
        margemMinimaPct: 15,
        // Frete e frota
        freteModo: 'por_km', // 'por_km' | 'faixas'
        freteTaxaSaida: 40,
        freteRsKm: 4.5,
        freteMinimo: 90,
        freteIdaVolta: true,
        caminhaoCapacidadeKg: 8000,
        caminhaoCompMaxM: 6.5,
        taxaMunckPadrao: 150,
        validadeDias: 7,
        limiarReajustePct: 5,
        // Escoramento (informativo)
        escoraEspLinhasM: 1.0,
        escoraEspNaLinhaM: 1.0,
        // Referência para análise da tabela de preços
        refVaoM: 4,
        refLarguraM: 4,
        refSobrecarga: 2,
        // Textos da proposta
        condicoes: 'Pagamento: 50% no pedido e 50% na entrega (Pix ou transferência).\n' +
          'Prazo de entrega: a combinar após confirmação do pedido.\n' +
          'Não incluso: escoramento, concreto da capa, armadura negativa/distribuição e mão de obra de montagem.',
        observacoesTecnicas: 'Montagem e escoramento conforme orientação técnica. ' +
          'Quantidades calculadas a partir das medidas informadas pelo cliente; conferir na obra antes da produção.'
      },
      insumos: [
        ins('cimento', 'Cimento CP-II', 'saco 50 kg', 38),
        ins('areia', 'Areia média', 'm³', 120),
        ins('brita', 'Brita 0', 'm³', 130),
        ins('aco', 'Aço adicional CA-50/60', 'kg', 8),
        ins('i_tr8', 'Treliça TR08644', 'barra 12 m', 62),
        ins('i_tr12', 'Treliça TR12645', 'barra 12 m', 78),
        ins('i_tr16', 'Treliça TR16745', 'barra 12 m', 95),
        ins('i_h7', 'Lajota cerâmica H7 (30x20)', 'un', 1.1),
        ins('i_h8', 'Lajota cerâmica H8 (30x20)', 'un', 1.3),
        ins('i_eps8', 'EPS H8 (metro linear)', 'm', 6.5),
        ins('i_eps12', 'EPS H12 (metro linear)', 'm', 9.5)
      ],
      historico: [],
      trelicas: [
        { id: 'tr8', codigo: 'TR08644', alturaCm: 8, kgM: 0.735, insumoId: 'i_tr8' },
        { id: 'tr12', codigo: 'TR12645', alturaCm: 12, kgM: 0.886, insumoId: 'i_tr12' },
        { id: 'tr16', codigo: 'TR16745', alturaCm: 16, kgM: 1.016, insumoId: 'i_tr16' }
      ],
      enchimentos: [
        { id: 'h7', nome: 'Lajota cerâmica H7', tipo: 'ceramica', alturaCm: 7, larguraCm: 30, comprimentoCm: 20,
          intereixoCm: 42, perdaPct: 5, consumoCapaM3M2: 0.050, pesoKg: 2.2, insumoId: 'i_h7', precoTabelaM2: 55 },
        { id: 'h8', nome: 'Lajota cerâmica H8', tipo: 'ceramica', alturaCm: 8, larguraCm: 30, comprimentoCm: 20,
          intereixoCm: 42, perdaPct: 5, consumoCapaM3M2: 0.055, pesoKg: 2.5, insumoId: 'i_h8', precoTabelaM2: 60 },
        { id: 'eps8', nome: 'EPS H8', tipo: 'eps', alturaCm: 8, larguraCm: 30, comprimentoCm: 100,
          intereixoCm: 42, perdaPct: 2, consumoCapaM3M2: 0.060, pesoKg: 0.45, insumoId: 'i_eps8', precoTabelaM2: 62 },
        { id: 'eps12', nome: 'EPS H12', tipo: 'eps', alturaCm: 12, larguraCm: 30, comprimentoCm: 100,
          intereixoCm: 42, perdaPct: 2, consumoCapaM3M2: 0.070, pesoKg: 0.65, insumoId: 'i_eps12', precoTabelaM2: 72 }
      ],
      faixasFrete: [
        { id: 'fx1', ateKm: 6, valorViagem: 90, descricao: 'Barigui / CIC próximo / entorno' },
        { id: 'fx2', ateKm: 14, valorViagem: 140, descricao: 'Araucária urbana / Tatuquara / CIC' },
        { id: 'fx3', ateKm: 25, valorViagem: 210, descricao: 'Curitiba / Fazenda Rio Grande / Campo Largo' },
        { id: 'fx4', ateKm: 40, valorViagem: 320, descricao: 'SJP / Contenda / Colombo / Balsa Nova' }
      ],
      // TABELA DE VÃOS DE EXEMPLO — NÃO USAR EM OBRA. Substituir pela tabela do fabricante/engenheiro.
      vaos: [
        { id: 'v1', enchimentoId: 'h7', sobrecarga: 1.0, vaoMax: 4.0, trelicaId: 'tr8', acoKgM: 0, armadura: '—' },
        { id: 'v2', enchimentoId: 'h7', sobrecarga: 1.0, vaoMax: 4.6, trelicaId: 'tr8', acoKgM: 0.25, armadura: '1 Ø 6,3 mm' },
        { id: 'v3', enchimentoId: 'h7', sobrecarga: 2.0, vaoMax: 3.6, trelicaId: 'tr8', acoKgM: 0, armadura: '—' },
        { id: 'v4', enchimentoId: 'h7', sobrecarga: 2.0, vaoMax: 4.2, trelicaId: 'tr8', acoKgM: 0.25, armadura: '1 Ø 6,3 mm' },
        { id: 'v5', enchimentoId: 'h8', sobrecarga: 1.0, vaoMax: 4.4, trelicaId: 'tr8', acoKgM: 0, armadura: '—' },
        { id: 'v6', enchimentoId: 'h8', sobrecarga: 2.0, vaoMax: 4.0, trelicaId: 'tr8', acoKgM: 0, armadura: '—' },
        { id: 'v7', enchimentoId: 'h8', sobrecarga: 2.0, vaoMax: 4.6, trelicaId: 'tr8', acoKgM: 0.39, armadura: '2 Ø 5,0 mm' },
        { id: 'v7b', enchimentoId: 'h8', sobrecarga: 3.0, vaoMax: 3.3, trelicaId: 'tr8', acoKgM: 0, armadura: '—' },
        { id: 'v7c', enchimentoId: 'h8', sobrecarga: 3.0, vaoMax: 4.1, trelicaId: 'tr8', acoKgM: 0.49, armadura: '2 Ø 6,3 mm' },
        { id: 'v8', enchimentoId: 'eps8', sobrecarga: 2.0, vaoMax: 4.0, trelicaId: 'tr8', acoKgM: 0, armadura: '—' },
        { id: 'v9', enchimentoId: 'eps8', sobrecarga: 2.0, vaoMax: 4.8, trelicaId: 'tr8', acoKgM: 0.39, armadura: '2 Ø 5,0 mm' },
        { id: 'v9b', enchimentoId: 'eps8', sobrecarga: 3.0, vaoMax: 3.3, trelicaId: 'tr8', acoKgM: 0, armadura: '—' },
        { id: 'v9c', enchimentoId: 'eps8', sobrecarga: 3.0, vaoMax: 3.7, trelicaId: 'tr8', acoKgM: 0.31, armadura: '2 Ø 5,0 mm' },
        { id: 'v9d', enchimentoId: 'eps8', sobrecarga: 3.0, vaoMax: 4.3, trelicaId: 'tr8', acoKgM: 0.49, armadura: '2 Ø 6,3 mm' },
        { id: 'v10', enchimentoId: 'eps12', sobrecarga: 2.0, vaoMax: 5.2, trelicaId: 'tr12', acoKgM: 0, armadura: '—' },
        { id: 'v11', enchimentoId: 'eps12', sobrecarga: 2.0, vaoMax: 6.0, trelicaId: 'tr12', acoKgM: 0.62, armadura: '2 Ø 6,3 mm' },
        { id: 'v12', enchimentoId: 'eps12', sobrecarga: 3.0, vaoMax: 4.8, trelicaId: 'tr12', acoKgM: 0, armadura: '—' },
        { id: 'v13', enchimentoId: 'eps12', sobrecarga: 3.0, vaoMax: 5.6, trelicaId: 'tr12', acoKgM: 0.62, armadura: '2 Ø 6,3 mm' },
        { id: 'v14', enchimentoId: 'eps12', sobrecarga: 3.0, vaoMax: 6.4, trelicaId: 'tr16', acoKgM: 0.99, armadura: '2 Ø 8,0 mm' }
      ],
      mapaNfe: {},
      orcamentos: []
    };
  }

  /** Garante que um banco antigo/importado tenha todos os campos atuais. */
  function normalizar(db) {
    const base = padrao();
    if (!db || typeof db !== 'object') return base;
    db.params = Object.assign({}, base.params, db.params || {});
    // Migra dados genéricos antigos para Lajes Independência
    if (!db.params.fabricaNome || db.params.fabricaNome === 'Lajes Exemplo') {
      db.params.fabricaNome = base.params.fabricaNome;
    }
    if (!db.params.fabricaCidade || db.params.fabricaCidade === 'Sua cidade - UF') {
      db.params.fabricaCidade = base.params.fabricaCidade;
      db.params.fabricaEndereco = base.params.fabricaEndereco;
      db.params.fabricaCep = base.params.fabricaCep;
      db.params.fabricaLat = base.params.fabricaLat;
      db.params.fabricaLon = base.params.fabricaLon;
    }
    if (db.params.fabricaTelefone === '(00) 00000-0000') {
      db.params.fabricaTelefone = base.params.fabricaTelefone;
    }
    ['insumos', 'historico', 'trelicas', 'enchimentos', 'vaos', 'faixasFrete', 'orcamentos'].forEach(k => {
      if (!Array.isArray(db[k])) db[k] = base[k];
    });
    // Garante pesoKg padrão nos enchimentos antigos
    db.enchimentos.forEach(e => {
      if (e.pesoKg === undefined || e.pesoKg === null || e.pesoKg === '') {
        const ref = base.enchimentos.find(b => b.id === e.id);
        e.pesoKg = ref ? ref.pesoKg : (e.tipo === 'eps' ? 0.5 : 2.4);
      }
    });
    db.orcamentos.forEach(o => {
      o.cliente = Object.assign({ nome: '', telefone: '', cep: '', bairro: '', cidade: '', endereco: '' }, o.cliente || {});
      if (!Array.isArray(o.ambientes)) o.ambientes = [];
      o.ambientes.forEach(a => {
        if (!Array.isArray(a.descontos)) a.descontos = [];
        if (!Array.isArray(a.vigotasExtra)) a.vigotasExtra = [];
      });
      if (o.retiraNaFabrica === undefined) o.retiraNaFabrica = false;
      if (o.viagensManual === undefined) o.viagensManual = null;
      if (o.usarMunck === undefined) o.usarMunck = false;
      if (o.freteManual === undefined) o.freteManual = null;
    });
    db.mapaNfe = db.mapaNfe || {};
    let maxSeq = 0;
    db.orcamentos.forEach(o => {
      const m = String(o.numero || '').match(/-(\d+)$/);
      if (m) maxSeq = Math.max(maxSeq, parseInt(m[1], 10) || 0);
    });
    db.seq = Math.max(parseInt(db.seq, 10) || 1, maxSeq + 1);
    db.versao = VERSAO;
    return db;
  }

  function carregar() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? normalizar(JSON.parse(raw)) : padrao();
    } catch (e) {
      console.error('Falha ao carregar dados', e);
      return padrao();
    }
  }

  function salvar(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return true;
    } catch (e) {
      console.error('Falha ao salvar', e);
      return false;
    }
  }

  function novoOrcamento(db) {
    const ano = new Date().getFullYear();
    const usados = new Set((db.orcamentos || []).map(o => o.numero));
    let numero;
    do {
      numero = `${ano}-${String(db.seq++).padStart(4, '0')}`;
    } while (usados.has(numero));
    const enchPadrao = db.enchimentos[0] ? db.enchimentos[0].id : '';
    return {
      id: uid('orc'),
      numero,
      data: hoje(),
      criadoEm: new Date().toISOString(),
      status: 'rascunho',
      motivoPerda: '',
      cliente: { nome: '', telefone: '', cep: '', bairro: '', cidade: 'Araucária - PR', endereco: '' },
      retiraNaFabrica: false,
      distanciaKm: 0,
      rotaInfo: '',
      viagensManual: null,
      usarMunck: false,
      freteManual: null,
      ambientes: [novoAmbiente(enchPadrao, 1)],
      precoManual: null,
      descontoPct: 0,
      observacoes: '',
      snapshot: null
    };
  }

  function novoAmbiente(enchimentoId, n) {
    return {
      id: uid('amb'), nome: `Ambiente ${n || 1}`, vao: '', largura: '',
      enchimentoId: enchimentoId || '', sobrecarga: 2, apoioCm: '',
      descontos: [], vigotasExtra: []
    };
  }

  const Store = { STORAGE_KEY, padrao, normalizar, carregar, salvar, novoOrcamento, novoAmbiente, uid, hoje };
  if (typeof module !== 'undefined' && module.exports) module.exports = Store;
  else root.Store = Store;
})(typeof window !== 'undefined' ? window : globalThis);
