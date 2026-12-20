/* =========================================================================
 * Interface do Orçador de Lajes (vanilla JS, sem dependências).
 * Telas: Orçamentos, Editor de orçamento, Custos, Painel, Configurações.
 * ========================================================================= */
(function () {
  'use strict';

  let db = Store.carregar();
  const view = document.getElementById('view');
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));

  /* ----------------------------- Formatação ----------------------------- */
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const fR = v => (Number.isFinite(v) ? BRL.format(v) : '—');
  const fN = (v, d = 2) => (Number.isFinite(v)
    ? v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
  const fI = v => fN(v, 0);
  const fP = v => (v === null || v === undefined || !Number.isFinite(v) ? '—' : fN(v, 1) + '%');
  const fD = iso => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function num(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const x = parseFloat(String(v === null || v === undefined ? '' : v).replace(',', '.'));
    return Number.isFinite(x) ? x : 0;
  }
  const clone = o => JSON.parse(JSON.stringify(o));
  const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const STATUS = { todos: 'Todos', rascunho: 'Rascunho', enviado: 'Enviado', fechado: 'Fechado', perdido: 'Perdido' };
  const MOTIVOS = ['Preço', 'Prazo de entrega', 'Fechou com concorrente', 'Cliente desistiu / adiou a obra', 'Sem resposta', 'Outro'];
  const ROTULO_SC = { 0.5: 'Forro sem acesso', 1: 'Forro / cobertura', 1.5: 'Residencial leve', 2: 'Residencial (piso)',
    2.5: 'Residencial c/ paredes leves', 3: 'Comercial / escritório', 4: 'Garagem / depósito leve', 5: 'Depósito' };

  const ui = { filtro: 'todos', busca: '', periodo: 'mes', lendoIa: false, accConfig: new Set() };
  const plantasSessao = {}; // { [orcId]: { nome, isPdf, mimeType, base64, previewUrl } }

  /* ----------------------------- Persistência ----------------------------- */
  let saveTimer = null;
  function setSaveStatus(t) { $('#save-status').textContent = t; }
  function persistir(imediato) {
    clearTimeout(saveTimer);
    const go = () => setSaveStatus(Store.salvar(db) ? '✓ salvo' : '⚠ erro ao salvar');
    if (imediato) go();
    else { setSaveStatus('salvando…'); saveTimer = setTimeout(go, 400); }
  }

  /* ----------------------------- UI helpers ----------------------------- */
  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }

  function modal(html, okText, okClass, wide) {
    return new Promise(resolve => {
      const dlg = $('#modal');
      if (dlg.open) dlg.close('cancel');
      dlg.classList.toggle('modal-lg', !!wide);
      $('#modal-body').innerHTML = html;
      const ok = $('#modal-ok');
      ok.textContent = okText || 'OK';
      ok.className = 'btn ' + (okClass || 'btn-primary');
      dlg.returnValue = '';
      const onCancel = () => dlg.close('cancel');
      $('#modal-cancel').onclick = onCancel;
      const onBackdrop = ev => { if (ev.target === dlg) dlg.close('cancel'); };
      const onClose = () => {
        dlg.removeEventListener('close', onClose);
        dlg.removeEventListener('click', onBackdrop);
        if (dlg.returnValue !== 'ok') return resolve(null);
        const vals = {};
        $$('#modal-body [name]').forEach(el => { vals[el.name] = el.type === 'checkbox' ? el.checked : el.value; });
        resolve(vals);
      };
      dlg.addEventListener('close', onClose);
      dlg.addEventListener('click', onBackdrop);
      dlg.showModal();
    });
  }
  async function confirmar(msgHtml, okText, okClass) {
    return !!(await modal(`<p>${msgHtml}</p>`, okText || 'Confirmar', okClass || 'btn-primary'));
  }

  function campo(label, inputHtml, hint) {
    return `<label class="campo">${label}${inputHtml}${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
  }
  function lerValor(el) {
    if (el.type === 'checkbox') return el.checked;
    const t = el.dataset.tipo;
    if (t === 'num') return el.value === '' ? '' : num(el.value);
    if (t === 'numnull') return el.value === '' ? null : num(el.value);
    return el.value;
  }
  function setPath(obj, path, val) {
    const ks = path.split('.');
    let t = obj;
    for (let i = 0; i < ks.length - 1; i++) t = t[ks[i]];
    t[ks[ks.length - 1]] = val;
  }
  function baixar(nome, conteudo, tipo) {
    const blob = new Blob([conteudo], { type: tipo });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  async function copiar(texto) {
    try {
      await navigator.clipboard.writeText(texto);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = texto;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('Texto copiado.');
  }
  let tituloOriginal = document.title;
  function imprimir(html, titulo) {
    $('#print-area').innerHTML = html;
    tituloOriginal = document.title;
    document.title = titulo;
    window.print();
  }
  window.addEventListener('afterprint', () => { document.title = tituloOriginal; });
  $('#modal-body').addEventListener('change', ev => {
    if (ev.target && ev.target.id === 'ia-ench-todos' && ev.target.value) {
      $$('#modal-body select[name^="ench_"]').forEach(s => { s.value = ev.target.value; });
    }
  });

  const enchPorId = id => db.enchimentos.find(e => e.id === id);
  const insumoPorId = id => db.insumos.find(i => i.id === id);
  const travadoOrc = o => o.status === 'fechado' || o.status === 'perdido';
  const calcDe = o => (travadoOrc(o) && o.snapshot ? o.snapshot : Calc.calcOrcamento(db, o));
  const totalVigotas = c => c.vigotas.reduce((s, v) => s + v.qtd, 0);
  function validade(o) {
    const d = new Date((o.data || Store.hoje()) + 'T12:00:00');
    d.setDate(d.getDate() + num(db.params.validadeDias));
    return d.toISOString().slice(0, 10);
  }
  function sobrecargas(extra) {
    const s = new Set(db.vaos.map(v => num(v.sobrecarga)));
    if (extra !== undefined && extra !== '') s.add(num(extra));
    return Array.from(s).sort((a, b) => a - b);
  }
  function ajustarSobrecarga(sug) {
    const lista = sobrecargas();
    if (!lista.length) return num(sug) || 2;
    const alvo = num(sug) || 2;
    const ok = lista.find(s => s >= alvo - 1e-6);
    return ok !== undefined ? ok : lista[lista.length - 1];
  }
  const rotuloSc = s => `${ROTULO_SC[s] || 'Sobrecarga'} – ${fN(s, 1)} kN/m²`;

  /* ============================== Roteamento ============================== */
  function rota() {
    const partes = location.hash.replace(/^#\/?/, '').split('/');
    return { r: partes[0] || 'orcamentos', id: partes[1] };
  }
  function render() {
    const { r, id } = rota();
    const aba = r === 'orc' ? 'orcamentos' : r;
    document.body.classList.toggle('com-barra-orc', r === 'orc');
    $$('.tabbar a').forEach(a => a.classList.toggle('ativo', a.dataset.tab === aba));
    $('#brand-fabrica').textContent = db.params.fabricaNome || '';
    document.title = (db.params.fabricaNome ? db.params.fabricaNome + ' – ' : '') + 'Orçador de Lajes';
    view.oninput = null;
    view.onclick = null;
    view.onchange = null;
    switch (r) {
      case 'orc': viewOrc(id); break;
      case 'custos': viewCustos(); break;
      case 'painel': viewPainel(); break;
      case 'config': viewConfig(); break;
      default: viewLista();
    }
  }
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

  /* ============================== Lista ============================== */
  function viewLista() {
    const diasBackup = db.ultimoBackup ? (Date.now() - new Date(db.ultimoBackup).getTime()) / 864e5 : Infinity;
    view.innerHTML = `
      <div class="card-head">
        <h1>Orçamentos</h1>
        <button class="btn btn-primary" data-acao="novo">+ Novo orçamento</button>
      </div>
      ${db.orcamentos.length && diasBackup > 7 ? `<div class="info">💾 Os dados ficam salvos neste aparelho. Faça um backup em <a href="#/config">Config → Exportar backup</a>.</div>` : ''}
      <input type="search" id="busca" placeholder="Buscar por cliente, cidade ou nº" value="${esc(ui.busca)}">
      <div class="filtros" style="margin-top:.6rem">
        ${Object.keys(STATUS).map(s => `<button class="chip ${ui.filtro === s ? 'ativo' : ''}" data-filtro="${s}">${STATUS[s]}</button>`).join('')}
      </div>
      <div class="lista" id="lista"></div>`;
    desenharLista();
    $('#busca').oninput = e => { ui.busca = e.target.value; desenharLista(); };
    view.onclick = e => {
      const chip = e.target.closest('[data-filtro]');
      if (chip) { ui.filtro = chip.dataset.filtro; viewLista(); return; }
      const b = e.target.closest('[data-acao]');
      if (!b) return;
      if (b.dataset.acao === 'novo') novoOrc();
      if (b.dataset.acao === 'exemplo') criarExemplo();
    };
  }
  function desenharLista() {
    const q = semAcento(ui.busca.trim());
    const itens = db.orcamentos
      .filter(o => (ui.filtro === 'todos' || o.status === ui.filtro) &&
        (!q || semAcento([o.numero, o.cliente.nome, o.cliente.bairro, o.cliente.cidade].join(' ')).includes(q)))
      .sort((a, b) => (b.data || '').localeCompare(a.data || '') || b.numero.localeCompare(a.numero));
    const lista = $('#lista');
    if (!itens.length) {
      lista.innerHTML = `<div class="vazio">Nenhum orçamento encontrado.<br><br>
        ${db.orcamentos.length ? '' : '<button class="btn" data-acao="exemplo">Criar um orçamento de exemplo</button>'}</div>`;
      return;
    }
    lista.innerHTML = itens.map(o => {
      const c = calcDe(o);
      return `<a class="item-orc" href="#/orc/${o.id}">
        <div>
          <div class="titulo">${esc(o.cliente.nome || '(sem nome)')} <span class="badge st-${o.status}">${STATUS[o.status]}</span></div>
          <small>Nº ${esc(o.numero)} · ${fD(o.data)}${o.cliente.cidade ? ' · ' + esc(o.cliente.cidade) : ''} · ${fN(c.areaLiquida)} m²</small>
        </div>
        <div class="valor">${fR(c.precoFinal)}<br><small><span class="dot dot-${c.semaforo}"></span> ${fP(c.margemPct)}</small></div>
      </a>`;
    }).join('');
  }
  function novoOrc() {
    const o = Store.novoOrcamento(db);
    db.orcamentos.unshift(o);
    persistir(true);
    location.hash = '#/orc/' + o.id;
  }
  function criarExemplo() {
    const o = Store.novoOrcamento(db);
    const e1 = enchPorId('h8') ? 'h8' : (db.enchimentos[0] || {}).id;
    const e2 = enchPorId('eps12') ? 'eps12' : e1;
    o.cliente = { nome: 'Cliente Exemplo', telefone: '(41) 99999-0000', cep: '83702-000', bairro: 'Centro', cidade: 'Araucária - PR', endereco: 'Av. Victor do Amaral, 500' };
    o.distanciaKm = 9;
    o.rotaInfo = 'Atalho regional: Araucária – Centro (~9 km da fábrica)';
    const a1 = Object.assign(Store.novoAmbiente(e1, 1), { nome: 'Sala / cozinha', vao: 3.8, largura: 6.2, sobrecarga: 2 });
    a1.descontos.push({ id: Store.uid('d'), tipo: 'abertura', a: 1.0, b: 2.4 });
    const a2 = Object.assign(Store.novoAmbiente(e1, 2), { nome: 'Quartos', vao: 3.2, largura: 7.0, sobrecarga: 2 });
    const a3 = Object.assign(Store.novoAmbiente(e2, 3), { nome: 'Garagem', vao: 5.0, largura: 3.5, sobrecarga: 3 });
    o.ambientes = [a1, a2, a3];
    db.orcamentos.unshift(o);
    persistir(true);
    location.hash = '#/orc/' + o.id;
  }

  /* ============================== Editor de orçamento ============================== */
  function htmlAmbiente(a, travado) {
    const dis = travado ? 'disabled' : '';
    if (!a.enchimentoId && db.enchimentos[0]) a.enchimentoId = db.enchimentos[0].id;
    const capa = num(db.params.capaCm);
    const enchOpts = db.enchimentos.map(e =>
      `<option value="${esc(e.id)}" ${e.id === a.enchimentoId ? 'selected' : ''}>${esc(e.nome)} (laje h=${fN(num(e.alturaCm) + capa, 0)} cm)</option>`).join('');
    const scOpts = sobrecargas(a.sobrecarga).map(s =>
      `<option value="${s}" ${num(a.sobrecarga) === s ? 'selected' : ''}>${rotuloSc(s)}</option>`).join('');
    const nInput = (attr, val, extra) =>
      `<input ${attr} data-tipo="num" type="number" step="any" min="0" inputmode="decimal" value="${esc(val)}" ${dis} ${extra || ''}>`;

    const temExtras = a.descontos.length > 0 || a.vigotasExtra.length > 0 || (a.apoioCm !== '' && a.apoioCm !== null && a.apoioCm !== undefined);
    const resumoExtras = [];
    if (a.descontos.length) resumoExtras.push(`${a.descontos.length} desconto(s)`);
    if (a.vigotasExtra.length) resumoExtras.push(`${a.vigotasExtra.length} ajuste(s) vigota`);
    if (num(a.sobrecarga) !== 2) resumoExtras.push(`${fN(num(a.sobrecarga), 1)} kN/m²`);
    if (a.apoioCm !== '' && a.apoioCm !== null && a.apoioCm !== undefined) resumoExtras.push(`apoio ${a.apoioCm} cm`);

    return `<div class="amb" data-amb="${a.id}">
      <div class="amb-head">
        <input data-a="nome" value="${esc(a.nome)}" ${dis} aria-label="Nome do ambiente">
        ${travado ? '' : `<button type="button" class="btn btn-icon btn-sm" data-acao="dup-amb" title="Duplicar ambiente">⧉</button>
        <button type="button" class="btn btn-icon btn-sm btn-vermelho" data-acao="del-amb" title="Remover ambiente">✕</button>`}
      </div>
      <div class="grid g2">
        ${campo('Vão (m) – vigota', nInput('data-a="vao" class="input-destaque"', a.vao, 'placeholder="Ex.: 3,80"'))}
        ${campo('Largura (m)', nInput('data-a="largura" class="input-destaque"', a.largura, 'placeholder="Ex.: 5,20"'))}
      </div>
      <div style="margin-top:.55rem">
        ${campo('Tipo de laje / enchimento', `<select data-a="enchimentoId" ${dis}>${enchOpts}</select>`)}
      </div>
      <div class="amb-res" data-res="${a.id}"></div>
      <details class="mais-opcoes" ${temExtras ? 'open' : ''}>
        <summary>⚙ Opções deste ambiente${resumoExtras.length ? ` (${esc(resumoExtras.join(' · '))})` : ' (aberturas, carga, apoio, vigotas)'}</summary>
        <div class="grid g2" style="margin-top:.45rem">
          ${campo('Uso / sobrecarga', `<select data-a="sobrecarga" data-tipo="num" ${dis}>${scOpts}</select>`)}
          ${campo('Apoio por lado (cm)', nInput('data-a="apoioCm"', a.apoioCm, `placeholder="${esc(db.params.apoioCm)} cm (padrão)"`))}
        </div>
        <div class="sublista">
          <h3>Descontos (escada, shaft ou trecho maciço)</h3>
          ${a.descontos.map(d => `<div class="subitem" data-desc="${d.id}">
            ${campo('Tipo', `<select data-d="tipo" ${dis}>
                <option value="abertura" ${d.tipo === 'abertura' ? 'selected' : ''}>Abertura (escada/shaft)</option>
                <option value="macica" ${d.tipo === 'macica' ? 'selected' : ''}>Trecho maciço</option></select>`)}
            ${campo('Medida A (m)', `<input data-d="a" data-tipo="num" type="number" step="any" min="0" inputmode="decimal" value="${esc(d.a)}" ${dis}>`)}
            ${campo('Medida B (m)', `<input data-d="b" data-tipo="num" type="number" step="any" min="0" inputmode="decimal" value="${esc(d.b)}" ${dis}>`)}
            ${travado ? '<span></span>' : '<button type="button" class="btn btn-icon btn-sm" data-acao="del-desc" title="Remover">✕</button>'}
          </div>`).join('')}
          ${travado ? '' : '<button type="button" class="btn btn-sm" data-acao="add-desc">+ Desconto de área</button>'}
        </div>
        <div class="sublista">
          <h3>Ajustes manuais de vigotas (${a.vigotasExtra.length})</h3>
          <p class="hint" style="margin:0 0 .35rem">Para vigotas cortadas por escada/abertura.</p>
          ${a.vigotasExtra.map(v => {
            const sinal = num(v.qtd) < 0 ? -1 : 1;
            const qtdAbs = v.qtd === '' || v.qtd === null || v.qtd === undefined ? '' : Math.abs(num(v.qtd));
            return `<div class="subitem vig" data-vig="${v.id}">
              ${campo('Operação', `<select data-v-sinal ${dis}>
                <option value="-1" ${sinal < 0 ? 'selected' : ''}>Remover (−)</option>
                <option value="1" ${sinal > 0 ? 'selected' : ''}>Adicionar (+)</option>
              </select>`)}
              ${campo('Comprimento (m)', `<input data-v="comp" data-tipo="num" type="number" step="any" min="0" inputmode="decimal" value="${esc(v.comp)}" ${dis}>`)}
              ${campo('Quantidade', `<input data-v-abs data-tipo="num" type="number" step="1" min="0" inputmode="numeric" value="${esc(qtdAbs)}" ${dis}>`)}
              ${travado ? '<span></span>' : '<button type="button" class="btn btn-icon btn-sm" data-acao="del-vig" title="Remover">✕</button>'}
            </div>`;
          }).join('')}
          ${travado ? '' : '<button type="button" class="btn btn-sm" data-acao="add-vig">+ Ajuste de vigota</button>'}
        </div>
      </details>
    </div>`;
  }

  function viewOrc(id) {
    const o = db.orcamentos.find(x => x.id === id);
    if (!o) { view.innerHTML = '<div class="vazio">Orçamento não encontrado. <a href="#/orcamentos">Voltar</a></div>'; return; }
    const travado = travadoOrc(o);
    const dis = travado ? 'disabled' : '';
    const txt = (f, val, ph, extra) => `<input data-f="${f}" value="${esc(val)}" ${dis} placeholder="${ph || ''}" ${extra || ''}>`;
    const temFreteAvancado = !!(o.cliente.endereco || o.viagensManual || (o.freteManual !== null && o.freteManual !== '') || o.usarMunck);
    const temPrecoAjuste = num(o.descontoPct) > 0 || (o.precoManual !== null && o.precoManual !== undefined && o.precoManual !== '');

    view.innerHTML = `
      <div class="card-head">
        <div>
          <a href="#/orcamentos" class="muted" style="text-decoration:none;font-size:.88rem">← Voltar aos orçamentos</a>
          <h1>Nº ${esc(o.numero)} <span class="badge st-${o.status}">${STATUS[o.status]}</span></h1>
        </div>
        <div class="acoes">
          <button type="button" class="btn btn-sm" data-acao="duplicar">Duplicar</button>
          <button type="button" class="btn btn-sm btn-vermelho" data-acao="excluir">Excluir</button>
        </div>
      </div>
      ${travado ? `<div class="info">Orçamento <b>${STATUS[o.status].toLowerCase()}</b>${o.motivoPerda ? ` (motivo: ${esc(o.motivoPerda)}${o.detalhePerda ? ' – ' + esc(o.detalhePerda) : ''})` : ''}.
        Valores congelados em ${fD(o.snapshot && o.snapshot.calculadoEm)}.
        <button type="button" class="btn btn-sm" data-acao="reabrir" style="margin-left:.4rem">Reabrir para editar</button></div>` : ''}
      <div class="layout-orc">
        <div>
          <section class="card">
            <h2>👤 Cliente</h2>
            <div class="grid g2 g2-stack">
              ${campo('Nome do cliente', txt('cliente.nome', o.cliente.nome, 'Ex.: João da Silva'))}
              ${campo('WhatsApp / telefone', txt('cliente.telefone', o.cliente.telefone, '(41) 98888-7777', 'type="tel" inputmode="tel"'))}
            </div>
            <details class="mais-opcoes" ${o.observacoes ? 'open' : ''}>
              <summary>Data e observações da proposta${o.observacoes ? ' (com observação)' : ''}</summary>
              <div class="grid" style="margin-top:.45rem">
                ${campo('Data do orçamento', `<input data-f="data" type="date" value="${esc(o.data)}" ${dis}>`)}
                ${campo('Observações (saem na proposta PDF)', `<textarea data-f="observacoes" ${dis} placeholder="Ex.: entrega com descarga manual; prazo de 10 dias">${esc(o.observacoes)}</textarea>`)}
              </div>
            </details>
          </section>

          <section class="card">
            <h2>🚚 Entrega e frete</h2>
            <div class="seg-toggle" role="group" aria-label="Modo de entrega">
              <button type="button" class="${!o.retiraNaFabrica ? 'ativo' : ''}" data-acao="set-retira" data-val="0" ${dis}>🚚 Entregar na obra</button>
              <button type="button" class="${o.retiraNaFabrica ? 'ativo' : ''}" data-acao="set-retira" data-val="1" ${dis}>🏭 Cliente retira (R$ 0)</button>
            </div>
            <div id="frete-campos" style="${o.retiraNaFabrica ? 'display:none' : ''}">
              <div class="grid g2 g2-stack">
                ${campo('Região rápida (Araucária / Curitiba / RMC)', `<select id="atalho-rmc" ${dis}>
                  <option value="">— escolher bairro / cidade —</option>
                  ${Frete.ATALHOS_RMC.map((a, idx) => `<option value="${idx}">${esc(a.rotulo)} (~${a.km} km)</option>`).join('')}
                </select>`)}
                ${campo('Ou buscar pelo CEP da obra', `<div class="cep-row">
                  <input data-f="cliente.cep" id="inp-cep" value="${esc(o.cliente.cep || '')}" placeholder="83700-000" inputmode="numeric" ${dis}>
                  ${travado ? '' : '<button type="button" class="btn btn-sm btn-primary" data-acao="buscar-cep">🔍 CEP</button>'}
                </div>`)}
              </div>
              <div class="grid g2" style="margin-top:.55rem;align-items:end">
                ${campo('Distância de ida (km)', `<input data-f="distanciaKm" id="inp-km" data-tipo="num" type="number" step="any" min="0" inputmode="decimal" value="${esc(o.distanciaKm || '')}" ${dis}>`)}
                <div>
                  ${travado ? '' : '<button type="button" class="btn btn-bloco" data-acao="calc-rota" id="btn-rota">📍 Medir km pelo endereço</button>'}
                </div>
              </div>
              <details class="mais-opcoes" ${temFreteAvancado ? 'open' : ''}>
                <summary>Endereço completo, nº de viagens, Munck e Google Maps</summary>
                <div class="frete-origem" style="margin-top:.45rem">
                  🏭 Saída: ${esc([db.params.fabricaEndereco, db.params.fabricaCidade].filter(Boolean).join(', '))}
                </div>
                <div class="grid g2 g2-stack">
                  ${campo('Rua e número da obra', txt('cliente.endereco', o.cliente.endereco, 'Ex.: Rua das Flores, 250'))}
                  ${campo('Bairro', txt('cliente.bairro', o.cliente.bairro || '', 'Ex.: Costeira / Tatuquara'))}
                  ${campo('Cidade - UF', txt('cliente.cidade', o.cliente.cidade, 'Ex.: Araucária - PR'))}
                  <div style="align-self:end">
                    <button type="button" class="btn btn-bloco" data-acao="abrir-maps">🗺️ Abrir rota no Google Maps</button>
                  </div>
                </div>
                <hr>
                <div class="grid g2">
                  ${campo('Nº de viagens', `<input data-f="viagensManual" id="inp-viagens" data-tipo="numnull" type="number" step="1" min="1" inputmode="numeric" value="${o.viagensManual === null || o.viagensManual === undefined ? '' : esc(o.viagensManual)}" placeholder="automático" ${dis}>`)}
                  ${campo('Frete fechado manual (R$)', `<input data-f="freteManual" data-tipo="numnull" type="number" step="any" min="0" inputmode="decimal" value="${o.freteManual === null || o.freteManual === undefined ? '' : esc(o.freteManual)}" placeholder="automático" ${dis}>`)}
                </div>
                <label class="campo check" style="margin-top:.45rem;color:var(--texto)">
                  <input type="checkbox" data-f="usarMunck" ${o.usarMunck ? 'checked' : ''} ${dis}>
                  Descarga com caminhão Munck (+${fR(num(db.params.taxaMunckPadrao))}/viagem)
                </label>
              </details>
            </div>
            <div class="frete-box" id="frete-resumo"></div>
          </section>

          <section class="card">
            <h2>📐 Lajes / ambientes (${o.ambientes.length})</h2>
            ${travado ? '' : `<div class="cta-duplo">
              <label class="btn btn-ia" title="Tirar foto ou enviar PDF da planta">
                📷 Foto / PDF (IA)
                <input type="file" id="planta-file" accept="image/*,application/pdf" hidden>
              </label>
              <button type="button" class="btn btn-primary" data-acao="add-amb">+ Novo ambiente</button>
            </div>`}
            <div id="ia-status"></div>
            ${plantasSessao[o.id] ? htmlPlantaAnexada(o.id, travado) : ''}
            <p class="hint" style="margin:.2rem 0 .6rem">Vão = lado em que correm as vigotas (geralmente o menor lado do cômodo).</p>
            <div id="ambientes">${o.ambientes.map(a => htmlAmbiente(a, travado)).join('')}</div>
            ${travado || !o.ambientes.length ? '' : '<button type="button" class="btn btn-bloco btn-primary" data-acao="add-amb">+ Adicionar outro ambiente</button>'}
          </section>
        </div>

        <div class="resumo-col" id="secao-resumo">
          <section class="card">
            <div id="resumo-topo"></div>
            <details class="mais-opcoes" ${temPrecoAjuste ? 'open' : ''}>
              <summary>💲 Dar desconto ou definir preço fechado manual</summary>
              <div class="grid g2" style="margin-top:.45rem">
                ${campo('Desconto (%)', `<input data-f="descontoPct" data-tipo="num" type="number" step="any" min="0" max="100" inputmode="decimal" value="${esc(o.descontoPct || '')}" ${dis}>`)}
                ${campo('Preço fechado (R$)', `<input data-f="precoManual" data-tipo="numnull" type="number" step="any" min="0" inputmode="decimal" value="${o.precoManual === null || o.precoManual === undefined ? '' : esc(o.precoManual)}" placeholder="vazio = sugerido" ${dis}>`)}
              </div>
              ${o.status === 'enviado' ? '<p class="hint">Preço travado ao enviar. Apague o preço fechado para voltar ao sugerido.</p>' : ''}
            </details>

            <div style="margin-top:.75rem">
              <div class="cta-duplo">
                <button type="button" class="btn btn-whats" data-acao="whats">📲 WhatsApp</button>
                <button type="button" class="btn btn-primary" data-acao="proposta">📄 Proposta PDF</button>
              </div>
              <details class="mais-opcoes">
                <summary>💬 Prévia e modelo da mensagem do WhatsApp</summary>
                <div class="filtros" style="margin-top:.4rem">
                  ${Object.keys(ESTILOS_WHATS).map(k => `<button type="button" class="chip ${(ui.estiloWhats || 'completa') === k ? 'ativo' : ''}" data-acao="estilo-whats" data-estilo="${k}">${ESTILOS_WHATS[k]}</button>`).join('')}
                </div>
                <p class="hint" style="margin:0 0 .4rem">Completa: tudo detalhado · Enxuta: sem quantitativos de peças · Entrega: romaneio p/ motorista com link do mapa.</p>
                <div id="wpp-previa"></div>
              </details>
              <div class="acoes" style="margin-top:.6rem">
                <button type="button" class="btn btn-sm" data-acao="copiar" style="flex:1">📋 Copiar texto</button>
                <button type="button" class="btn btn-sm" data-acao="producao" style="flex:1">🏭 Produção</button>
                <button type="button" class="btn btn-sm" data-acao="csv" style="flex:1">📊 Excel</button>
              </div>
            </div>

            <div id="resumo-base"></div>

            ${travado ? '' : `<hr>
            <div class="acoes">
              ${o.status === 'rascunho' ? '<button type="button" class="btn btn-bloco" data-acao="enviado">✉ Marcar proposta como enviada</button>' : ''}
              <button type="button" class="btn btn-verde" data-acao="fechado" style="flex:1">✓ Fechou venda</button>
              <button type="button" class="btn btn-vermelho" data-acao="perdido" style="flex:1">✗ Perdeu</button>
            </div>`}
          </section>
        </div>
      </div>
      <div class="barra-orc-mobile" id="barra-orc-mobile"></div>`;

    atualizarCalculo(o);

    const achaAmb = el => o.ambientes.find(a => a.id === el.closest('[data-amb]').dataset.amb);

    view.oninput = ev => {
      const el = ev.target;
      if (travadoOrc(o)) return;
      const val = lerValor(el);
      if (el.dataset.f) {
        setPath(o, el.dataset.f, val);
        if (el.dataset.f === 'distanciaKm') o.rotaInfo = '';
        if (el.dataset.f === 'retiraNaFabrica') {
          const fc = $('#frete-campos');
          if (fc) fc.style.display = val ? 'none' : '';
        }
      }
      else if (el.dataset.a) achaAmb(el)[el.dataset.a] = val;
      else if (el.dataset.d) {
        const amb = achaAmb(el);
        const d = amb.descontos.find(x => x.id === el.closest('[data-desc]').dataset.desc);
        d[el.dataset.d] = val;
      } else if (el.dataset.v || el.hasAttribute('data-v-sinal') || el.hasAttribute('data-v-abs')) {
        const amb = achaAmb(el);
        const row = el.closest('[data-vig]');
        const v = amb.vigotasExtra.find(x => x.id === row.dataset.vig);
        if (el.dataset.v) v[el.dataset.v] = val;
        else {
          const s = Number($('[data-v-sinal]', row).value) < 0 ? -1 : 1;
          const rawAbs = $('[data-v-abs]', row).value;
          v.qtd = rawAbs === '' ? '' : Math.abs(Math.round(num(rawAbs))) * s;
        }
      } else return;
      o.atualizadoEm = new Date().toISOString();
      persistir();
      atualizarCalculo(o);
    };

    view.onchange = async ev => {
      const el = ev.target;
      if (el.id === 'planta-file' && el.files && el.files[0]) {
        const arq = el.files[0];
        el.value = '';
        await processarPlantaIa(o, arq);
        return;
      }
      if (el.id === 'atalho-rmc' && el.value !== '') {
        const at = Frete.ATALHOS_RMC[Number(el.value)];
        if (at) {
          o.cliente.cidade = at.cidade;
          if (!o.cliente.bairro && at.rotulo.includes('–')) {
            o.cliente.bairro = at.rotulo.split('–')[1].split('/')[0].trim();
          }
          o.distanciaKm = at.km;
          o.rotaInfo = `Atalho regional: ${at.rotulo} (~${at.km} km de ida)`;
          o.atualizadoEm = new Date().toISOString();
          persistir(true);
          viewOrc(o.id);
        }
      }
    };

    view.onclick = async ev => {
      const btn = ev.target.closest('[data-acao]');
      if (!btn) return;
      const acao = btn.dataset.acao;
      const amb = btn.closest('[data-amb]') ? achaAmb(btn) : null;
      switch (acao) {
        case 'ir-resumo': {
          const sec = $('#secao-resumo');
          if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        case 'set-retira':
          if (travado) return;
          o.retiraNaFabrica = btn.dataset.val === '1';
          break;
        case 'buscar-cep':
          await acaoBuscarCep(o);
          return;
        case 'calc-rota':
          await acaoCalcularRota(o, btn);
          return;
        case 'abrir-maps':
          window.open(Frete.linkGoogleMaps(db.params, o.cliente), '_blank', 'noopener');
          return;
        case 'reler-ia': {
          const notaEl = $('#ia-nota');
          const nota = notaEl ? notaEl.value.trim() : '';
          const modoEl = $('#ia-modo-rapido');
          const modo = modoEl ? modoEl.value : 'tecnica';
          if (plantasSessao[o.id]) {
            await executarExtracaoIa(o, plantasSessao[o.id], { notaUsuario: nota, modo, ignorarCache: true });
          }
          return;
        }
        case 'editar-planta':
        case 'medir-planta': {
          const arq = plantasSessao[o.id];
          if (!arq) return;
          await abrirFluxoEditorPlanta(o, arq, acao === 'medir-planta' ? 'medir' : 'recorte');
          return;
        }
        case 'rem-planta':
          if (plantasSessao[o.id] && plantasSessao[o.id].isPdf) URL.revokeObjectURL(plantasSessao[o.id].previewUrl);
          delete plantasSessao[o.id];
          viewOrc(o.id);
          return;
        case 'add-amb': {
          const ult = o.ambientes[o.ambientes.length - 1];
          const novo = Store.novoAmbiente(ult ? ult.enchimentoId : '', o.ambientes.length + 1);
          if (ult) novo.sobrecarga = ult.sobrecarga;
          o.ambientes.push(novo);
          break;
        }
        case 'dup-amb': {
          const c = clone(amb);
          c.id = Store.uid('amb');
          c.nome = amb.nome + ' (cópia)';
          c.descontos.forEach(d => { d.id = Store.uid('d'); });
          c.vigotasExtra.forEach(v => { v.id = Store.uid('v'); });
          o.ambientes.splice(o.ambientes.indexOf(amb) + 1, 0, c);
          break;
        }
        case 'del-amb':
          if (!(await confirmar(`Remover o ambiente <b>${esc(amb.nome)}</b>?`, 'Remover', 'btn-vermelho'))) return;
          o.ambientes = o.ambientes.filter(a => a !== amb);
          break;
        case 'add-desc': amb.descontos.push({ id: Store.uid('d'), tipo: 'abertura', a: '', b: '' }); break;
        case 'del-desc': {
          const did = btn.closest('[data-desc]').dataset.desc;
          amb.descontos = amb.descontos.filter(d => d.id !== did);
          break;
        }
        case 'add-vig': amb.vigotasExtra.push({ id: Store.uid('v'), comp: '', qtd: -1 }); break;
        case 'del-vig': {
          const vid = btn.closest('[data-vig]').dataset.vig;
          amb.vigotasExtra = amb.vigotasExtra.filter(v => v.id !== vid);
          break;
        }
        case 'proposta': {
          const c = calcDe(o);
          if (!(await okParaSaida(c))) return;
          imprimirProposta(o, c);
          if (o.status === 'rascunho') toast('Depois de enviar ao cliente, marque como "Enviado".');
          return;
        }
        case 'whats': {
          const c = calcDe(o);
          if (!(await okParaSaida(c))) return;
          abrirWhats(o, c);
          return;
        }
        case 'estilo-whats': {
          ui.estiloWhats = btn.dataset.estilo;
          $$('[data-acao="estilo-whats"]').forEach(b => b.classList.toggle('ativo', b.dataset.estilo === ui.estiloWhats));
          atualizarCalculo(o);
          return;
        }
        case 'copiar': copiar(textoWhats(o, calcDe(o))); return;
        case 'producao': {
          const c = calcDe(o);
          if (!(await okParaSaida(c))) return;
          imprimirProducao(o, c);
          return;
        }
        case 'csv': baixarCsvProducao(o, calcDe(o)); return;
        case 'enviado': {
          const c = Calc.calcOrcamento(db, o);
          if (!Number.isFinite(c.precoFinal) || c.precoFinal <= 0) {
            toast('Preencha os ambientes com medidas válidas antes de marcar como enviado.');
            return;
          }
          if (!(await okParaSaida(c))) return;
          if (!(num(o.precoManual) > 0)) o.precoManual = c.precoFinal;
          o.status = 'enviado';
          o.enviadoEm = new Date().toISOString();
          toast(`Marcado como enviado. Preço travado em ${fR(o.precoManual)}.`);
          break;
        }
        case 'fechado': {
          const c = Calc.calcOrcamento(db, o);
          if (!(await okParaSaida(c))) return;
          const r = await modal(`<h2>Fechar pedido</h2>
            <p>Confirme o valor efetivamente vendido. Ele é usado no raio-x de margem.</p>
            ${campo('Valor vendido (R$)', `<input name="valor" type="number" step="any" min="0.01" required value="${Number.isFinite(c.precoFinal) && c.precoFinal > 0 ? c.precoFinal.toFixed(2) : ''}">`)}`,
            'Fechar pedido', 'btn-verde');
          if (!r) return;
          o.precoManual = num(r.valor);
          o.status = 'fechado';
          o.motivoPerda = '';
          o.fechadoEm = new Date().toISOString();
          o.snapshot = Calc.calcOrcamento(db, o);
          toast('Pedido fechado! A ordem de produção já pode ser impressa.');
          break;
        }
        case 'perdido': {
          const r = await modal(`<h2>Orçamento perdido</h2>
            ${campo('Motivo', `<select name="motivo" required><option value="">Selecione…</option>${MOTIVOS.map(m => `<option>${m}</option>`).join('')}</select>`)}
            <div style="height:.6rem"></div>
            ${campo('Detalhe (opcional)', '<input name="detalhe" placeholder="Ex.: concorrente cobrou R$ 52/m²">')}`,
            'Registrar perda', 'btn-vermelho');
          if (!r) return;
          o.status = 'perdido';
          o.motivoPerda = r.motivo;
          o.detalhePerda = r.detalhe;
          o.snapshot = Calc.calcOrcamento(db, o);
          break;
        }
        case 'reabrir':
          o.status = num(o.precoManual) > 0 ? 'enviado' : 'rascunho';
          o.snapshot = null;
          o.motivoPerda = '';
          o.detalhePerda = '';
          break;
        case 'duplicar': {
          const n = Store.novoOrcamento(db);
          const c = clone(o);
          Object.assign(c, { id: n.id, numero: n.numero, data: n.data, criadoEm: n.criadoEm, status: 'rascunho',
            motivoPerda: '', detalhePerda: '', snapshot: null, precoManual: null, enviadoEm: null, fechadoEm: null });
          db.orcamentos.unshift(c);
          persistir(true);
          toast(`Cópia criada: nº ${c.numero}`);
          location.hash = '#/orc/' + c.id;
          return;
        }
        case 'excluir':
          if (!(await confirmar(`Excluir o orçamento <b>${esc(o.numero)}</b>? Essa ação não pode ser desfeita.`, 'Excluir', 'btn-vermelho'))) return;
          db.orcamentos = db.orcamentos.filter(x => x !== o);
          persistir(true);
          location.hash = '#/orcamentos';
          return;
        default: return;
      }
      o.atualizadoEm = new Date().toISOString();
      persistir(true);
      viewOrc(o.id);
    };
  }

  function htmlPlantaAnexada(orcId, travado) {
    const arq = plantasSessao[orcId];
    if (!arq) return '';
    const tab = arq.tabelasPdf;
    return `<div class="planta-box">
      <div class="card-head" style="margin-bottom:.4rem">
        <strong>🖼️ Projeto anexado: ${esc(arq.nome)}</strong>
        <div class="acoes">
          ${travado || arq.isPdf ? '' : '<button type="button" class="btn btn-sm" data-acao="editar-planta">✂️ Recortar</button><button type="button" class="btn btn-sm" data-acao="medir-planta">📏 Medir por clique</button>'}
          <a class="btn btn-sm" href="${esc(arq.previewUrl)}" target="_blank" rel="noopener">Abrir tela cheia</a>
          <button type="button" class="btn btn-sm btn-ghost" data-acao="rem-planta">Fechar</button>
        </div>
      </div>
      ${tab && tab.areaTrelicadaM2 ? `<div class="hint" style="margin-bottom:.35rem">📐 Tabela vetorial do PDF: <b>${fN(tab.areaTrelicadaM2)} m²</b> treliçada${tab.panosTrelicados.length ? ` (${tab.panosTrelicados.length} panos)` : ''}${tab.areaMacicaM2 ? ` · ${fN(tab.areaMacicaM2)} m² maciça descontada` : ''}</div>` : ''}
      ${travado ? '' : `<div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.4rem">
        <select id="ia-modo-rapido" style="width:auto;min-height:34px;padding:.25rem .45rem">
          <option value="tecnica">🎯 Prancha Técnica</option>
          <option value="consenso">🔬 Consenso Duplo</option>
          <option value="rapido">⚡ Rápido</option>
        </select>
        <input id="ia-nota" placeholder="Dica opcional p/ IA (ex.: só pavimento superior)" style="flex:1;min-width:180px;min-height:34px;padding:.3rem .5rem">
        <button type="button" class="btn btn-sm btn-ia" data-acao="reler-ia">✨ Reler com IA</button>
      </div>`}
      <details open>
        <summary>Visualizar planta / croqui para conferência</summary>
        <div class="planta-preview">
          ${arq.isPdf
            ? `<iframe src="${esc(arq.previewUrl)}" title="PDF da planta"></iframe>`
            : `<img src="${esc(arq.previewUrl)}" alt="Planta anexada">`}
        </div>
      </details>
    </div>`;
  }

  async function pedirChaveIaRapido() {
    const cfg = IA.getConfig();
    const r = await modal(`<h2>Configurar leitura por IA (Google Gemini)</h2>
      <p class="muted">A planta já ficou aberta na tela para conferência. Para a IA ler as medidas automaticamente, cole sua chave gratuita do <b>Google AI Studio</b> (fica salva só neste aparelho).</p>
      ${campo('Chave da API Gemini (API Key)', `<input name="apiKey" type="password" placeholder="AIza..." value="${esc(cfg.apiKey)}" autocomplete="off">`,
        'Crie grátis em aistudio.google.com → Get API key.')}
      <div style="height:.5rem"></div>
      ${campo('Modelo', `<input name="modelo" value="${esc(cfg.modelo)}">`, 'Recomendado: gemini-3.5-flash-lite (rápido e econômico).')}`,
      'Salvar e ler planta');
    if (!r || !String(r.apiKey || '').trim()) return false;
    IA.setConfig(r.apiKey, r.modelo);
    return true;
  }

  async function processarPlantaIa(o, file) {
    const setPrep = msg => {
      const box = $('#ia-status');
      if (box) box.innerHTML = msg ? `<div class="ia-loading"><span class="spinner"></span><span>${esc(msg)}</span></div>` : '';
    };
    let arq;
    try {
      setPrep('Preparando imagem/PDF da planta…');
      arq = await IA.prepararArquivo(file, setPrep);
      setPrep('');
    } catch (e) {
      setPrep('');
      toast(e.message);
      return;
    }
    if (plantasSessao[o.id] && plantasSessao[o.id].isPdf) URL.revokeObjectURL(plantasSessao[o.id].previewUrl);
    plantasSessao[o.id] = arq;
    viewOrc(o.id);
    await abrirFluxoEditorPlanta(o, arq, 'recorte');
  }

  async function abrirFluxoEditorPlanta(o, arq, abaInicial) {
    if (!window.Medidor || arq.isPdf) {
      await executarExtracaoIa(o, arq, { notaUsuario: '', modo: 'tecnica' });
      return;
    }
    const escolha = await Medidor.abrirEditor(arq, { abaInicial });
    if (!escolha) return;
    if (escolha.arquivoOriginal) {
      plantasSessao[o.id] = escolha.arquivoOriginal;
    }
    const arqBase = plantasSessao[o.id] || arq;
    const tabAtiva = escolha.tabelaPavimento || arqBase.tabelasPdf || null;

    if (escolha.acao === 'medido') {
      if (!escolha.ambientes.length) {
        toast('Nenhum ambiente foi marcado na planta.');
        return;
      }
      const dadosMed = {
        resumo: 'Medidas obtidas pelo Medidor Determinístico por Clique (0% IA).',
        ambientes: escolha.ambientes,
        _modeloUsado: 'Medidor por clique (determinístico)',
        _validacao: IA.validarLeitura({ ambientes: escolha.ambientes }, tabAtiva)
      };
      await revisarAmbientesIa(o, Object.assign({}, arqBase, { tabelasPdf: tabAtiva }), dadosMed);
      return;
    }

    const cotasRegiao = (window.PdfParser && Array.isArray(arqBase.itensTexto) && arqBase.itensTexto.length)
      ? PdfParser.extrairCotasDaRegiao(arqBase.itensTexto, escolha.rectNorm, tabAtiva)
      : '';
    await executarExtracaoIa(o, Object.assign({}, escolha.arquivo, { tabelasPdf: tabAtiva }), {
      notaUsuario: escolha.notaUsuario,
      modo: escolha.modo,
      contextoPdf: (tabAtiva || cotasRegiao) ? { tabelas: tabAtiva, cotasRegiao } : null
    });
  }

  async function executarExtracaoIa(o, arq, opcoes) {
    if (ui.lendoIa) return;
    if (!IA.getConfig().apiKey) {
      const configurou = await pedirChaveIaRapido();
      if (!configurou) {
        toast('Planta anexada para conferência manual ou medição por clique.');
        return;
      }
    }
    const opts = typeof opcoes === 'object' && opcoes !== null ? opcoes : { notaUsuario: opcoes || '', modo: 'tecnica' };
    const setLoading = msg => {
      const box = $('#ia-status');
      if (box) box.innerHTML = msg ? `<div class="ia-loading"><span class="spinner"></span><span>${esc(msg)}</span></div>` : '';
    };
    ui.lendoIa = true;
    let dados;
    try {
      setLoading('Lendo cotas, ambientes e aberturas do projeto com IA…');
      dados = await IA.extrairAmbientes(arq, Object.assign({}, opts, { onStatus: setLoading }));
      setLoading('');
    } catch (e) {
      const box = $('#ia-status');
      if (box) box.innerHTML = `<div class="alerta">${esc(e.message)}</div>`;
      return;
    } finally {
      ui.lendoIa = false;
    }

    if (rota().r !== 'orc' || rota().id !== o.id) return;
    if (!dados.ambientes.length) {
      toast('A IA não encontrou ambientes com medidas na imagem.');
      return;
    }
    await revisarAmbientesIa(o, arq, dados);
  }

  function detectarEnchimentoSugerido(arq, dados, fallbackId) {
    const tipo = (arq && arq.tabelasPdf && arq.tabelasPdf.enchimentoTipo) ||
      (dados.enchimentoDetectado && dados.enchimentoDetectado !== 'desconhecido' ? dados.enchimentoDetectado : null);
    const hLaje = (arq && arq.tabelasPdf && arq.tabelasPdf.alturaTrelicadaCm) || num(dados.alturaLajeCm);
    const hBloco = hLaje > 0 ? hLaje - num(db.params.capaCm, 4) : 0;
    if (!tipo && !hBloco) return fallbackId;
    const candidatos = db.enchimentos.filter(e => (!tipo || e.tipo === tipo));
    if (!candidatos.length) return fallbackId;
    if (hBloco > 0) {
      const exato = candidatos.find(e => Math.abs(num(e.alturaCm) - hBloco) <= 1);
      if (exato) return exato.id;
    }
    return candidatos[0].id;
  }

  async function revisarAmbientesIa(o, arq, dados) {
    const ult = o.ambientes[o.ambientes.length - 1];
    const baseEnch = (ult && ult.enchimentoId) || (db.enchimentos[0] && db.enchimentos[0].id) || '';
    const enchPadrao = detectarEnchimentoSugerido(arq, dados, baseEnch);
    const temVazios = o.ambientes.some(a => !(num(a.vao) > 0) && !(num(a.largura) > 0));
    const enchOpts = sel => db.enchimentos.map(e =>
      `<option value="${esc(e.id)}" ${e.id === sel ? 'selected' : ''}>${esc(e.nome)}</option>`).join('');
    const scLista = sobrecargas();
    const badgeConf = c => {
      const k = c === 'alta' ? 'alta' : c === 'media' ? 'media' : 'baixa';
      const txt = c === 'alta' ? 'Alta' : c === 'media' ? 'Conferir' : '⚠ Baixa';
      return `<span class="badge conf-${k}">${txt}</span>`;
    };
    const val = dados._validacao;
    let bannerVal = '';
    if (val && val.areaAlvo) {
      const cls = val.status === 'validado' ? 'sem sem-verde' : (val.status === 'atencao' ? 'sem sem-amarelo' : 'sem sem-vermelho');
      const icone = val.status === 'validado' ? '🟢 Prova dos 9 validada' : (val.status === 'atencao' ? '🟡 Atenção na Prova dos 9' : '🔴 Divergência na Prova dos 9');
      bannerVal = `<div class="${cls}" style="padding:.55rem .8rem;margin:.4rem 0">
        <b>${icone}:</b> soma dos panos = <b>${fN(val.areaSomada)} m²</b> vs. tabela oficial = <b>${fN(val.areaAlvo)} m²</b> (desvio ${fP(val.erroPct)})${dados._autoCorrigido ? ' · auto-corrigido' : ''}.
        ${val.panosFaltando && val.panosFaltando.length ? `<br><b>Panos da tabela não encontrados:</b> ${esc(val.panosFaltando.join(', '))}` : ''}
      </div>`;
    }

    const cartoes = dados.ambientes.map((a, i) => {
      const sc = ajustarSobrecarga(a.sobrecargaSugerida);
      const descs = Array.isArray(a.descontos) ? a.descontos : [];
      const descTxt = descs.map(d => `${d.tipo === 'macica' ? 'Maciça' : 'Abertura'} ${fN(num(d.a))}×${fN(num(d.b))} m${d.descricao ? ' (' + d.descricao + ')' : ''}`).join('; ');
      return `<div class="ia-rev-card">
        <div class="ia-rev-topo">
          <input type="checkbox" name="inc_${i}" checked aria-label="Incluir ambiente">
          <input class="ia-rev-nome" name="nome_${i}" value="${esc(a.nome || 'Ambiente ' + (i + 1))}">
          ${badgeConf(a.confianca)}
        </div>
        <div class="grid g2">
          ${campo('Vão (m)', `<input class="input-destaque" name="vao_${i}" type="number" step="any" min="0" inputmode="decimal" value="${num(a.vao) > 0 ? num(a.vao) : ''}">`)}
          ${campo('Largura (m)', `<input class="input-destaque" name="larg_${i}" type="number" step="any" min="0" inputmode="decimal" value="${num(a.largura) > 0 ? num(a.largura) : ''}">`)}
        </div>
        ${a.memoriaMedida ? `<div class="hint" style="margin-top:4px">📐 ${esc(a.memoriaMedida)}</div>` : ''}
        ${a.observacao ? `<div class="hint" style="margin-top:2px">💡 ${esc(a.observacao)}</div>` : ''}
        ${descTxt ? `<div class="hint">➖ Descontos: ${esc(descTxt)}</div>` : ''}
        <details class="mais-opcoes" style="margin-top:.35rem;padding-top:.25rem">
          <summary>Tipo de laje e carga deste ambiente (${fN(sc, 1)} kN/m²)</summary>
          <div class="grid g2" style="margin-top:.35rem">
            ${campo('Enchimento', `<select name="ench_${i}">${enchOpts(enchPadrao)}</select>`)}
            ${campo('Sobrecarga', `<select name="sc_${i}">${scLista.map(s => `<option value="${s}" ${s === sc ? 'selected' : ''}>${fN(s, 1)} kN/m²</option>`).join('')}</select>`)}
          </div>
        </details>
      </div>`;
    }).join('');

    const r = await modal(`
      <h2>Revisar medidas (${dados.ambientes.length} ambiente${dados.ambientes.length > 1 ? 's' : ''})</h2>
      ${bannerVal}
      <div class="avisos"><b>Confira as cotas abaixo</b> antes de importar. As vigotas, treliças, blocos e preço serão calculados automaticamente.</div>
      ${dados.resumo ? `<p class="muted" style="margin:.35rem 0;font-size:.86rem">${esc(dados.resumo)}</p>` : ''}
      ${Array.isArray(dados.avisosGerais) && dados.avisosGerais.length
        ? `<div class="info">${dados.avisosGerais.map(esc).join('<br>')}</div>` : ''}
      ${!arq.isPdf ? `<details><summary>🖼️ Ver imagem da planta</summary><div class="planta-preview"><img src="${esc(arq.previewUrl)}" alt="Planta"></div></details>` : ''}
      <div style="margin-top:.55rem">
        ${campo('Aplicar tipo de laje em todos os ambientes:', `<select id="ia-ench-todos">${enchOpts(enchPadrao)}</select>`)}
      </div>
      <div class="ia-rev-lista">${cartoes}</div>
      ${temVazios ? `<label class="campo check" style="margin-top:.7rem"><input type="checkbox" name="substituirVazios" checked> Substituir ambientes em branco atuais</label>` : ''}
    `, 'Importar e calcular', 'btn-verde', true);

    if (!r) return;
    if (r.substituirVazios) {
      o.ambientes = o.ambientes.filter(a => num(a.vao) > 0 || num(a.largura) > 0);
    }
    let importados = 0;
    dados.ambientes.forEach((a, i) => {
      if (!r['inc_' + i]) return;
      const novo = Store.novoAmbiente(r['ench_' + i] || enchPadrao, o.ambientes.length + 1);
      novo.nome = String(r['nome_' + i] || '').trim() || `Ambiente ${o.ambientes.length + 1}`;
      novo.vao = r['vao_' + i] === '' ? '' : num(r['vao_' + i]);
      novo.largura = r['larg_' + i] === '' ? '' : num(r['larg_' + i]);
      novo.sobrecarga = num(r['sc_' + i]) || 2;
      if (Array.isArray(a.descontos)) {
        a.descontos.forEach(d => {
          if (num(d.a) > 0 && num(d.b) > 0) {
            novo.descontos.push({
              id: Store.uid('d'),
              tipo: d.tipo === 'macica' ? 'macica' : 'abertura',
              a: num(d.a),
              b: num(d.b)
            });
          }
        });
      }
      o.ambientes.push(novo);
      importados++;
    });

    if (!o.ambientes.length) o.ambientes.push(Store.novoAmbiente(enchPadrao, 1));
    o.atualizadoEm = new Date().toISOString();
    persistir(true);
    toast(`${importados} ambiente(s) importado(s) e calculado(s)!`);
    viewOrc(o.id);
  }

  async function acaoBuscarCep(o) {
    const inp = $('#inp-cep');
    const cepVal = inp ? inp.value : o.cliente.cep;
    try {
      toast('Consultando CEP…');
      const d = await Frete.buscarCep(cepVal);
      o.cliente.cep = d.cep;
      if (d.logradouro && !o.cliente.endereco) o.cliente.endereco = d.logradouro;
      else if (d.logradouro && !o.cliente.endereco.toLowerCase().includes(d.logradouro.toLowerCase())) {
        o.cliente.endereco = d.logradouro + (o.cliente.endereco ? ', ' + o.cliente.endereco : '');
      }
      if (d.bairro) o.cliente.bairro = d.bairro;
      if (d.cidade) o.cliente.cidade = d.cidade;
      persistir(true);
      viewOrc(o.id);
      const temNumero = /\d/.test(String(o.cliente.endereco || ''));
      const coordsCep = (!temNumero && Number.isFinite(d.lat) && Number.isFinite(d.lon))
        ? { lat: d.lat, lon: d.lon, displayName: [d.logradouro, d.bairro, d.cidade].filter(Boolean).join(', ') }
        : null;
      await acaoCalcularRota(o, $('#btn-rota'), coordsCep);
    } catch (e) {
      toast(e.message);
    }
  }

  async function acaoCalcularRota(o, btnEl, coordsConhecidas) {
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = '⏳ Calculando rota…'; }
    try {
      const r = await Frete.calcularDistanciaObra(db.params, o.cliente, coordsConhecidas);
      o.distanciaKm = r.km;
      o.rotaInfo = `${fN(r.km, 1)} km de ida (~${r.minutos} min de caminhão) via ${r.metodo}`;
      o.atualizadoEm = new Date().toISOString();
      persistir(true);
      toast(`Distância calculada: ${fN(r.km, 1)} km (~${r.minutos} min).`);
      viewOrc(o.id);
    } catch (e) {
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = '📍 Calcular km pela rota'; }
      toast(e.message);
    }
  }

  async function okParaSaida(c) {
    if (c.valido && !c.avisos.length) return true;
    return confirmar(`O cálculo tem avisos:<br>• ${c.avisos.map(esc).join('<br>• ')}<br><br>Gerar mesmo assim?`, 'Gerar mesmo assim');
  }

  function atualizarCalculo(o) {
    const c = calcDe(o);
    c.ambientes.forEach(a => {
      const el = view.querySelector(`[data-res="${a.id}"]`);
      if (!el) return;
      el.classList.toggle('erro', !a.valido);
      if (!a.valido && a.areaBruta === 0) { el.innerHTML = a.avisos.map(esc).join('<br>'); return; }
      const ench = a.enchUnidade === 'm' ? 'm de EPS' : 'lajotas';
      const arm = a.armadura && a.armadura !== '—' ? ` + ${esc(a.armadura)}` : '';
      el.innerHTML = `<b>${fN(a.areaLiquida)} m²</b> líquidos · laje h=${fN(a.alturaLajeCm, 0)} cm<br>
        ${a.nVig} vigotas de ${fN(a.comp)} m · ${a.trelica ? esc(a.trelica.codigo) + arm : 'treliça não definida'} ·
        ${fI(a.enchQtd)} ${ench} · ~${fI(a.escoras)} escoras
        ${a.avisos.length ? `<br><b>⚠ ${a.avisos.map(esc).join('<br>⚠ ')}</b>` : ''}`;
    });
    const topo = $('#resumo-topo');
    const base = $('#resumo-base');
    const fBox = $('#frete-resumo');
    const mobBar = $('#barra-orc-mobile');
    const wp = $('#wpp-previa');
    if (wp) wp.innerHTML = htmlPreviaWhats(o, c);
    if (topo) topo.innerHTML = htmlResumoTopo(c);
    if (base) base.innerHTML = htmlResumoBase(c);
    if (fBox) fBox.innerHTML = htmlResumoFrete(o, c);
    if (mobBar) {
      mobBar.innerHTML = `
        <div class="barra-orc-info" data-acao="ir-resumo" title="Tocar para ver resumo completo">
          <strong>${fR(c.precoFinal)} <small style="font-weight:500;color:var(--suave)">· ${fN(c.areaLiquida)} m²</small></strong>
          <small><span class="dot dot-${c.semaforo}"></span> Margem ${fP(c.margemPct)} · ${fR(c.precoM2)}/m² (ver resumo ↑)</small>
        </div>
        <div class="barra-orc-acoes">
          <button type="button" class="btn btn-sm btn-whats" data-acao="whats">📲 Whats</button>
          <button type="button" class="btn btn-sm btn-primary" data-acao="proposta">📄 PDF</button>
        </div>`;
    }
    const inpViagens = $('#inp-viagens');
    if (inpViagens && c.freteInfo) {
      inpViagens.placeholder = `${c.freteInfo.viagensSugeridas} (pelo peso)`;
    }
  }

  function htmlResumoFrete(o, c) {
    const fi = c.freteInfo;
    if (!fi) return '';
    const cap = num(db.params.caminhaoCapacidadeKg) || 8000;
    const compMax = num(db.params.caminhaoCompMaxM) || 6.5;
    const alertaComp = !fi.retira && c.maiorVigotaM > compMax + 1e-6
      ? `<div style="color:var(--vermelho);font-weight:600;margin-top:.25rem">⚠ Maior vigota (${fN(c.maiorVigotaM)} m) excede o limite configurado do caminhão (${fN(compMax)} m).</div>`
      : '';
    if (fi.retira) {
      return `<b>Cliente retira na fábrica: R$ 0,00</b><br>
        <span class="muted">Peso estimado da carga para o veículo do cliente: <b>${fI(c.pesoCargaKg)} kg</b> (vigotas ${fI(c.pesoKg)} kg + enchimento ${fI(c.pesoEnchKg)} kg) · Maior vigota: ${fN(c.maiorVigotaM)} m.</span>`;
    }
    return `<div class="linha" style="border:0;padding:0">
        <span><b>Frete total no orçamento:</b> ${esc(fi.regra)}${fi.viagens > 1 ? ` × ${fi.viagens} viagens` : ''}</span>
        <b style="font-size:1.05rem">${fR(fi.final)}</b>
      </div>
      ${o.rotaInfo ? `<div class="hint" style="margin-top:.2rem">🛣️ ${esc(o.rotaInfo)}</div>` : ''}
      <div class="hint" style="margin-top:.25rem">
        ⚖️ Carga total estimada: <b>${fI(c.pesoCargaKg)} kg</b> (vigotas ${fI(c.pesoKg)} kg + enchimento ${fI(c.pesoEnchKg)} kg)
        · Caminhão até ${fI(cap)} kg → <b>${fi.viagens} viagem(ns)</b>
        ${c.maiorVigotaM > 0 ? ` · Maior vigota: <b>${fN(c.maiorVigotaM)} m</b>` : ''}
        ${fi.manual && fi.calculado > 0 ? ` · (Automático daria ${fR(fi.calculado)})` : ''}
      </div>
      ${!fi.manual && !(fi.km > 0) ? '<div style="color:var(--amarelo);font-weight:600;margin-top:.25rem">⚠ Informe o CEP/endereço (ou escolha um atalho da RMC) para calcular o frete, ou marque "Cliente retira".</div>' : ''}
      ${alertaComp}`;
  }

  function htmlResumoTopo(c) {
    const p = db.params;
    const txt = { verde: 'Acima da margem alvo', amarelo: 'Entre a margem mínima e a alvo',
      vermelho: 'Abaixo da margem mínima', cinza: 'Sem preço definido' }[c.semaforo];
    return `<h2>Resumo</h2>
      <div class="kpis">
        <div class="kpi"><small>Área líquida</small><strong>${fN(c.areaLiquida)} m²</strong></div>
        <div class="kpi"><small>Preço final</small><strong>${fR(c.precoFinal)}</strong></div>
        <div class="kpi"><small>Preço por m²</small><strong>${fR(c.precoM2)}</strong></div>
      </div>
      <div class="sem sem-${c.semaforo}"><small>Margem líquida</small><br><strong>${fP(c.margemPct)}</strong> · ${txt}</div>
      <div class="linha"><span>Preço sugerido <small>(margem ${fP(num(p.margemAlvoPct))})</small></span><b>${fR(c.precoSugerido)}</b></div>
      <div class="linha"><span>Preço mínimo <small>(margem ${fP(num(p.margemMinimaPct))})</small></span><span>${fR(c.precoMinimo)}</span></div>
      <div class="linha"><span>Pela tabela atual de R$/m²</span><span>${fR(c.precoTabela)} <small>(margem ${fP(c.margemTabelaPct)})</small></span></div>`;
  }

  function htmlResumoBase(c) {
    const p = db.params;
    const tx = (num(p.impostosPct) + num(p.comissaoPct)) / 100;
    const impostos = c.precoFinal * tx;
    const lucro = c.precoFinal - impostos - c.custoDireto;
    return `
      <div class="linha total" style="margin-top:.6rem"><span>Preço final</span><span>${fR(c.precoFinal)}</span></div>
      ${c.avisos.length ? `<div class="avisos"><b>Atenção</b><ul>${c.avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
      <details>
        <summary>Composição do custo</summary>
        <div class="linha"><span>Vigotas (${fN(c.metrosVigota)} m)</span><span>${fR(c.custoVigotas)}</span></div>
        <div class="linha"><span>Enchimento</span><span>${fR(c.custoEnch)}</span></div>
        <div class="linha"><span>Custo fixo rateado</span><span>${fR(c.custoFixo)}</span></div>
        <div class="linha"><span>Frete${c.freteInfo ? (c.freteInfo.retira ? ' (retira)' : ` (${c.freteInfo.viagens} viag.)`) : ''}</span><span>${fR(c.frete)}</span></div>
        <div class="linha total"><span>Custo direto</span><span>${fR(c.custoDireto)}</span></div>
        <div class="linha"><span>Impostos + comissão (${fP(tx * 100)})</span><span>${fR(impostos)}</span></div>
        <div class="linha total"><span>Lucro líquido</span><span class="${lucro < 0 ? 'pos' : 'neg'}">${fR(lucro)}</span></div>
      </details>
      <details open>
        <summary>Materiais</summary>
        <div class="tabela-wrap"><table>
          <thead><tr><th>Vigota (treliça)</th><th class="num">Qtd</th><th class="num">Comp. (m)</th></tr></thead>
          <tbody>${c.vigotas.map(v => `<tr><td>${esc(v.codigo)}${v.armadura && v.armadura !== '—' ? ' + ' + esc(v.armadura) : ''}</td>
            <td class="num">${v.qtd}</td><td class="num">${fN(v.comp)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">—</td></tr>'}</tbody>
        </table></div>
        ${c.enchimentos.map(e => `<div class="linha"><span>${esc(e.nome)}</span><span>${fI(e.qtd)} ${e.unidade}</span></div>`).join('')}
        <div class="linha"><span>Escoras (estimativa)</span><span>${fI(c.escoras)}</span></div>
        <div class="linha"><span>Concreto da capa (obra)</span><span>${fN(c.capaM3)} m³</span></div>
        <div class="linha"><span>Peso total (vigotas + enchimento)</span><span>${fI(c.pesoCargaKg)} kg</span></div>
      </details>
      ${c.ambientes.some(a => a.vao > 0 && a.largura > 0) ? `<details><summary>Croqui esquemático (direção das vigotas)</summary>${svgCroqui(c)}</details>` : ''}
      ${c.vigotas.length && window.Corte ? `<details><summary>✂️ Plano de corte otimizado de treliças (PO)</summary>${htmlPlanoCorte(c)}</details>` : ''}
      ${c.ambientes.some(a => a.vao > 0 && a.largura > 0) ? `<details><summary>🔬 Memória de cálculo (auditoria passo a passo)</summary>${htmlMemoriaCalculo(c)}</details>` : ''}`;
  }

  function htmlPlanoCorte(c) {
    const barra = num(db.params.comprimentoBarraM) || 12;
    const planos = Corte.gerarPlanoOrcamento(c.vigotas, barra, 0.005, 1.0);
    if (!planos.length) return '<p class="muted">Sem vigotas para otimizar.</p>';
    return planos.map(pl => `<div style="margin-top:.45rem">
      <div class="linha" style="border:0">
        <b>${esc(pl.codigo)} (barras de ${fN(pl.compBarra, 0)} m)</b>
        <span><b>${pl.totalBarras} barra(s)</b> · aprov. <b>${fP(pl.aproveitamentoPct)}</b></span>
      </div>
      <div class="hint" style="margin-bottom:.3rem">
        ${pl.totalPecas} cortes (${fN(pl.totalMetrosPecas)} m úteis de ${fN(pl.totalMetrosComprados)} m) ·
        Pontas reaproveitáveis (≥1m): <b>${fN(pl.totalPontaUtil)} m</b> · Sucata: <b>${fN(pl.totalSucata)} m</b> (${fP(pl.perdaSucataPct)})
      </div>
      <div class="tabela-wrap"><table>
        <thead><tr><th>Qtd</th><th>Cortes na barra (m)</th><th class="num">Sobra</th></tr></thead>
        <tbody>${pl.padroes.map(pd => `<tr>
          <td><b>${pd.qtdBarras}×</b></td>
          <td>${pd.cortes.map(x => fN(x)).join(' + ')}</td>
          <td class="num">${fN(pd.sobra)} m${pd.pontaUtil ? ' <small>(útil)</small>' : ''}</td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>`).join('');
  }

  function htmlMemoriaCalculo(c) {
    const p = db.params;
    const modoTxt = { simples: 'largura ÷ intereixo', enchimento: 'inicia/termina c/ enchimento', vigota: 'inicia/termina c/ vigota' }[p.modoBorda] || p.modoBorda;
    const blocos = c.ambientes.filter(a => a.vao > 0 && a.largura > 0).map(a => {
      const e = enchPorId(a.enchimentoId);
      const inter = e ? num(e.intereixoCm) / 100 : 0;
      const perda = e ? num(e.perdaPct) : 0;
      const desc = a.areaAberturas + a.areaMacica;
      return `<div style="background:#f7f9fc;border:1px solid var(--borda);border-radius:8px;padding:.55rem .7rem;margin-top:.45rem;font-size:.82rem;line-height:1.45">
        <b>${esc(a.nome)}</b> (${fN(a.vao)} × ${fN(a.largura)} m · ${esc(a.enchimentoNome || '')})<br>
        • <b>Área:</b> bruta ${fN(a.areaBruta)} m²${desc > 0 ? ` − descontos ${fN(desc)} m²` : ''} = <b>${fN(a.areaLiquida)} m²</b>${p.areaIncluiApoio ? ' (c/ apoios)' : ' (vão livre)'}<br>
        • <b>Vigotas:</b> vão ${fN(a.vao)} m + apoios → comp. <b>${fN(a.comp)} m</b> · ${fN(a.largura)} m ÷ intereixo ${fN(inter)} m (${esc(modoTxt)}) = <b>${a.nVig} vigotas</b> (${fN(a.metrosVigota)} m lineares)<br>
        • <b>Enchimento:</b> ${a.linhas} fiadas${e && e.tipo === 'ceramica' ? ` × teto(${fN(a.vao)} ÷ ${fN(num(e.comprimentoCm) / 100)}) pçs` : ` × ${fN(a.vao)} m`}${desc > 0 ? ' − descontos' : ''} + ${fP(perda)} perda = <b>${fI(a.enchQtd)} ${a.enchUnidade}</b><br>
        • <b>Custo do ambiente:</b> vigotas ${fR(a.custoVigotas)} + enchimento ${fR(a.custoEnch)} = <b>${fR(a.custoVigotas + a.custoEnch)}</b>
      </div>`;
    }).join('');
    const divisor = 1 - (num(p.impostosPct) + num(p.comissaoPct) + num(p.margemAlvoPct)) / 100;
    return `${blocos}
      <div style="background:#eef4fb;border-radius:8px;padding:.55rem .7rem;margin-top:.45rem;font-size:.82rem;line-height:1.45">
        <b>Formação do preço sugerido:</b><br>
        • Custo direto = vigotas (${fR(c.custoVigotas)}) + enchimento (${fR(c.custoEnch)}) + fixo (${fR(c.custoFixo)}) + frete (${fR(c.frete)}) = <b>${fR(c.custoDireto)}</b><br>
        • Divisor = 1 − (${fP(num(p.impostosPct))} imp. + ${fP(num(p.comissaoPct))} com. + ${fP(num(p.margemAlvoPct))} margem) = <b>${fN(divisor, 3)}</b><br>
        • Preço sugerido = teto(${fR(c.custoDireto)} ÷ ${fN(divisor, 3)}) = <b>${fR(c.precoSugerido)}</b>
      </div>`;
  }

  /* ============================== Saídas ============================== */
  function primeiroNome(n) { return String(n || '').trim().split(/\s+/)[0]; }

  function enderecoObraTexto(o) {
    return [o.cliente.endereco, o.cliente.bairro, o.cliente.cidade, o.cliente.cep ? 'CEP ' + o.cliente.cep : '']
      .filter(Boolean).join(' – ');
  }

  function textoEntregaResumo(o, c) {
    if (o.retiraNaFabrica) return 'retirada na fábrica pelo cliente';
    if (c.frete > 0 || num(o.distanciaKm) > 0) {
      return `entrega na obra${c.freteInfo && c.freteInfo.viagens > 1 ? ` (${c.freteInfo.viagens} viagens)` : ''}${o.usarMunck ? ' c/ Munck' : ''}`;
    }
    return '';
  }

  const ESTILOS_WHATS = { completa: '✨ Completa', enxuta: '🎯 Enxuta', motorista: '🚚 Entrega' };
  function telefoneFabricaValido() {
    const t = String(db.params.fabricaTelefone || '').replace(/\D/g, '');
    return t.length >= 10 && !/^(\d)\1+$/.test(t.slice(2)) && !/^\d{2}0{8,9}$/.test(t);
  }
  const wq = s => String(s === null || s === undefined ? '' : s).replace(/\*/g, '');
  function semEmojis(t) {
    const E = '[\\u{1F000}-\\u{1FFFF}\\u2600-\\u27BF\\u2B50\\u23F3\\u2139\\uFE0F]';
    return t.replace(/\u2705/g, '-')
      .replace(new RegExp('^(?:' + E + ')+[ \\t]*', 'gmu'), '')
      .replace(new RegExp(E, 'gu'), '')
      .replace(/[ \t]+$/gm, '')
      .replace(/\u25b8/g, '-')
      .replace(/\n{3,}/g, '\n\n').trim();
  }

  function textoWhats(o, c, estilo) {
    estilo = estilo || ui.estiloWhats || 'completa';
    const p = db.params;
    const l = [];
    const nome = primeiroNome(o.cliente.nome);
    const ent = textoEntregaResumo(o, c);
    const fiN = c.freteInfo ? c.freteInfo.viagens : 1;

    if (estilo === 'motorista') {
      l.push(`🚚 *ENTREGA – Orçamento ${o.numero}*`);
      l.push(`🏭 ${wq(p.fabricaNome)}`);
      l.push('');
      l.push(`👤 *Cliente:* ${wq(o.cliente.nome || '—')}${o.cliente.telefone ? ' · ' + o.cliente.telefone : ''}`);
      l.push(`📍 *Obra:* ${wq(enderecoObraTexto(o) || '—')}`);
      l.push('');
      l.push('📦 *CARGA*');
      c.vigotas.forEach(v => l.push(`▸ ${v.qtd}× vigota ${wq(v.codigo)} de ${fN(v.comp)} m`));
      c.enchimentos.forEach(e => l.push(`▸ ${fI(e.qtd)} ${e.unidade === 'm' ? 'm de' : 'un. de'} ${wq(e.nome)}`));
      l.push('');
      l.push(`⚖️ Peso total: *${fI(c.pesoCargaKg)} kg* · Viagens: *${fiN}*`);
      if (c.maiorVigotaM > 0) l.push(`📏 Maior vigota: *${fN(c.maiorVigotaM)} m*`);
      if (o.usarMunck) l.push('🏗️ *Descarga com Munck*');
      if (!o.retiraNaFabrica) {
        l.push('');
        l.push(`🗺️ Rota: ${Frete.linkGoogleMaps(p, o.cliente)}`);
      }
      return semEmojis(l.join('\n'));
    }

    const enxuta = estilo === 'enxuta';
    l.push(`🏗️ *${wq(p.fabricaNome).toUpperCase()}*`);
    l.push('_Lajes pré-moldadas treliçadas_');
    l.push('');
    l.push(`Olá${nome ? ', *' + wq(nome) + '*' : ''}! 👋`);
    l.push('Foi um prazer atender você! Segue o seu orçamento:');
    l.push('');
    l.push(`📋 *ORÇAMENTO Nº ${o.numero}* · ${fD(o.data)}`);
    if (enderecoObraTexto(o)) l.push(`📍 ${wq(enderecoObraTexto(o))}`);
    l.push('');
    l.push('📐 *LAJES*');
    c.ambientes.forEach(a => {
      const nomeEnch = a.enchimentoNome || (enchPorId(a.enchimentoId) ? enchPorId(a.enchimentoId).nome : '');
      const desc = a.areaAberturas + a.areaMacica;
      l.push(`▸ *${wq(a.nome)}* (${fN(a.vao)} × ${fN(a.largura)} m)`);
      l.push(`   ${wq(nomeEnch)} · h=${fN(a.alturaLajeCm, 0)} cm · *${fN(a.areaLiquida)} m²*${desc > 0 ? ` _(já descontados ${fN(desc)} m² de vãos/maciça)_` : ''}`);
    });
    l.push('');
    l.push(`✅ Área total: *${fN(c.areaLiquida)} m²*`);
    l.push('');
    l.push('📦 *O QUE ESTÁ INCLUSO*');
    if (!enxuta) {
      l.push(`✅ ${fI(totalVigotas(c))} vigotas treliçadas sob medida`);
      c.enchimentos.forEach(e => l.push(`✅ ${fI(e.qtd)} ${e.unidade === 'm' ? 'm de' : 'un. de'} ${wq(e.nome)}`));
    } else {
      l.push('✅ Vigotas treliçadas sob medida');
      l.push('✅ Material de enchimento (' + c.enchimentos.map(e => wq(e.nome)).join(' + ') + ')');
    }
    l.push(o.retiraNaFabrica ? '🏭 Retirada na fábrica' : (ent ? `🚚 ${ent.charAt(0).toUpperCase() + ent.slice(1)}` : '🚚 Entrega a combinar'));
    l.push('');
    l.push('💰 *VALOR TOTAL*');
    l.push(`*${fR(c.precoFinal)}*  _(${fR(c.precoM2)} por m²)_`);
    l.push('');
    if (p.condicoes) {
      l.push('💳 *CONDIÇÕES*');
      String(p.condicoes).split('\n').map(s => s.trim()).filter(Boolean).forEach(s => l.push(`▸ ${wq(s)}`));
    }
    if (o.observacoes) l.push(`▸ ${wq(o.observacoes)}`);
    l.push('');
    l.push(`⏳ Proposta válida até *${fD(validade(o))}*`);
    if (!enxuta && c.escoras > 0) {
      l.push(`ℹ️ _Orientação: cerca de ${fI(c.escoras)} escoras e ${fN(c.capaM3)} m³ de concreto da capa (por conta da obra)._`);
    }
    l.push('');
    l.push('Qualquer dúvida é só me chamar por aqui. Será um prazer fechar negócio! 🤝');
    l.push('');
    l.push(`🏭 *${wq(p.fabricaNome)}*`);
    l.push(`📍 ${[p.fabricaEndereco, p.fabricaCidade].filter(Boolean).join(', ')}`);
    if (telefoneFabricaValido()) l.push(`📞 ${p.fabricaTelefone}`);
    return semEmojis(l.join('\n').replace(/\u00a0/g, ' '));
  }

  function abrirWhats(o, c, estilo) {
    let tel = String(o.cliente.telefone || '').replace(/\D/g, '');
    if (tel.length === 10 || tel.length === 11) tel = '55' + tel;
    const url = `https://api.whatsapp.com/send?${tel ? 'phone=' + tel + '&' : ''}text=${encodeURIComponent(textoWhats(o, c, estilo))}`;
    window.open(url, '_blank', 'noopener');
  }

  function htmlPreviaWhats(o, c) {
    const t = esc(textoWhats(o, c))
      .replace(/\*([^*\n]+)\*/g, '<b>$1</b>')
      .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!]|$)/gm, '$1<i>$2</i>');
    return `<div class="wpp-preview"><div class="wpp-bolha">${t}</div></div>`;
  }

  function svgCroqui(c) {
    const validos = c.ambientes.filter(a => a.vao > 0 && a.largura > 0);
    if (!validos.length) return '';
    return `<div class="croquis">${validos.map(a => {
      const escala = 110 / Math.max(a.vao, a.largura, 1);
      const w = Math.max(48, Math.round(a.largura * escala));
      const h = Math.max(48, Math.round(a.vao * escala));
      const ox = 56, oy = 22;
      const nLinhas = Math.min(14, Math.max(2, a.nVig));
      const linhas = [];
      for (let k = 1; k <= nLinhas; k++) {
        const x = (ox + (w * k) / (nLinhas + 1)).toFixed(1);
        linhas.push(`<line x1="${x}" y1="${oy + 2}" x2="${x}" y2="${oy + h - 2}" stroke="#1f4e79" stroke-width="1.2" stroke-dasharray="3,2"/>`);
      }
      return `<figure class="croqui-item">
        <svg viewBox="0 0 ${w + 72} ${h + 46}" width="${w + 72}" height="${h + 46}" role="img" aria-label="Croqui ${esc(a.nome)}">
          <rect x="${ox}" y="${oy}" width="${w}" height="${h}" fill="#f1f6fc" stroke="#1f4e79" stroke-width="2"/>
          ${linhas.join('')}
          <text x="${ox + w / 2}" y="${oy - 6}" text-anchor="middle" font-size="10" fill="#1d2733">${fN(a.largura)} m</text>
          <text x="${ox - 6}" y="${oy + h / 2}" text-anchor="end" dominant-baseline="middle" font-size="10" fill="#1d2733">${fN(a.vao)} m ↕</text>
          <text x="${ox + w / 2}" y="${oy + h + 14}" text-anchor="middle" font-size="9.5" fill="#5b6775">${a.nVig} vig. × ${fN(a.comp)} m</text>
        </svg>
        <figcaption>${esc(a.nome)}</figcaption>
      </figure>`;
    }).join('')}</div>`;
  }

  function cabecalhoDoc(titulo, o, extraMeta) {
    const p = db.params;
    const endFab = [p.fabricaEndereco, p.fabricaCidade, p.fabricaCep ? 'CEP ' + p.fabricaCep : ''].filter(Boolean).join(' · ');
    return `<div class="doc-head">
      <div><h1>${esc(p.fabricaNome)}</h1><div>${esc(p.fabricaDoc)} · ${esc(p.fabricaTelefone)}<br>${esc(endFab)}</div></div>
      <div class="meta"><b>${titulo} Nº ${esc(o.numero)}</b><br>Data: ${fD(o.data)}${extraMeta || ''}</div>
    </div>`;
  }

  function imprimirProposta(o, c) {
    const p = db.params;
    const linhasAmb = c.ambientes.map(a => {
      const nomeEnch = a.enchimentoNome || (enchPorId(a.enchimentoId) ? enchPorId(a.enchimentoId).nome : '');
      const desc = a.areaAberturas + a.areaMacica > 0
        ? `<br><small>descontos: ${fN(a.areaAberturas + a.areaMacica)} m²</small>` : '';
      return `<tr><td>${esc(a.nome)}</td><td>${fN(a.vao)} × ${fN(a.largura)} m</td>
        <td>Treliçada ${esc(nomeEnch)} – h=${fN(a.alturaLajeCm, 0)} cm</td>
        <td class="num">${fN(a.areaLiquida)}${desc}</td></tr>`;
    }).join('');
    const html = `<div class="doc">
      ${cabecalhoDoc('PROPOSTA', o, `<br>Validade: ${fD(validade(o))}`)}
      <h2>Cliente e obra</h2>
      <div><b>${esc(o.cliente.nome || '—')}</b>${o.cliente.telefone ? ' · ' + esc(o.cliente.telefone) : ''}<br>
        Obra: ${esc(enderecoObraTexto(o) || '—')}</div>
      <h2>Lajes orçadas</h2>
      <table><thead><tr><th>Ambiente</th><th>Vão × largura</th><th>Tipo de laje</th><th class="num">Área líquida (m²)</th></tr></thead>
        <tbody>${linhasAmb}</tbody></table>
      <h2>Materiais fornecidos</h2>
      <table><thead><tr><th>Item</th><th class="num">Quantidade</th></tr></thead><tbody>
        ${c.vigotas.map(v => `<tr><td>Vigota treliçada ${esc(v.codigo)} – ${fN(v.comp)} m</td><td class="num">${v.qtd} un.</td></tr>`).join('')}
        ${c.enchimentos.map(e => `<tr><td>${esc(e.nome)}</td><td class="num">${fI(e.qtd)} ${e.unidade === 'm' ? 'm' : 'un.'}</td></tr>`).join('')}
        <tr><td>Logística (${o.retiraNaFabrica ? 'cliente retira na fábrica' : `entrega na obra${o.usarMunck ? ' c/ Munck' : ''}`})</td>
            <td class="num">${o.retiraNaFabrica ? 'retira' : 'incluso'}</td></tr>
      </tbody></table>
      <div class="total-box"><span>Valor total</span><b>${fR(c.precoFinal)}</b></div>
      <p>Área total: <b>${fN(c.areaLiquida)} m²</b> · Valor por m²: <b>${fR(c.precoM2)}</b></p>
      <h2>Orientações técnicas (estimativas)</h2>
      <p class="pequeno">Escoramento: aprox. ${fI(c.escoras)} escoras (linhas a cada ${fN(num(p.escoraEspLinhasM))} m).
Concreto da capa (${fN(num(p.capaCm), 0)} cm), por conta do cliente: aprox. ${fN(c.capaM3)} m³.
${esc(p.observacoesTecnicas)}</p>
      <h2>Condições</h2>
      <p class="pequeno">${esc(p.condicoes)}${o.observacoes ? '\n\n' + esc(o.observacoes) : ''}</p>
      <div class="assin"><div>${esc(p.fabricaNome)}</div><div>De acordo – ${esc(o.cliente.nome || 'Cliente')}</div></div>
    </div>`;
    imprimir(html, `Proposta ${o.numero} - ${o.cliente.nome || 'cliente'}`);
  }

  function imprimirProducao(o, c) {
    const p = db.params;
    const barra = num(p.comprimentoBarraM) || 12;
    const porTrelica = {};
    c.vigotas.forEach(v => { porTrelica[v.codigo] = (porTrelica[v.codigo] || 0) + v.comp * v.qtd; });
    const html = `<div class="doc">
      ${cabecalhoDoc('ORDEM DE PRODUÇÃO', o, `<br>Status: ${STATUS[o.status]}`)}
      <div><b>Cliente:</b> ${esc(o.cliente.nome || '—')}${o.cliente.telefone ? ' (' + esc(o.cliente.telefone) + ')' : ''}<br>
        <b>Obra:</b> ${esc(enderecoObraTexto(o) || '—')}<br>
        <b>Logística:</b> ${o.retiraNaFabrica ? 'Cliente retira na fábrica' : `${fN(num(o.distanciaKm), 1)} km de ida · ${c.freteInfo ? c.freteInfo.viagens : 1} viagem(ns)${o.usarMunck ? ' · Descarga c/ MUNCK' : ''}`} &nbsp;|&nbsp;
        <b>Peso carga:</b> ${fI(c.pesoCargaKg)} kg (vigotas ${fI(c.pesoKg)} kg + ench. ${fI(c.pesoEnchKg)} kg) &nbsp;|&nbsp;
        <b>Entrega prevista:</b> ____/____/______</div>
      <h2>Vigotas – lista consolidada</h2>
      <table><thead><tr><th>Treliça</th><th>Armadura adicional</th><th class="num">Comprimento (m)</th><th class="num">Qtd</th><th class="num">Metros</th><th>✓</th></tr></thead><tbody>
        ${c.vigotas.map(v => `<tr><td>${esc(v.codigo)}</td><td>${esc(v.armadura || '—')}</td><td class="num">${fN(v.comp)}</td>
          <td class="num"><b>${v.qtd}</b></td><td class="num">${fN(v.comp * v.qtd)}</td><td>☐</td></tr>`).join('')}
      </tbody></table>
      <h2>Plano de corte otimizado de treliças (barras de ${fN(barra, 0)} m)</h2>
      ${window.Corte && c.vigotas.length ? htmlPlanoCorte(c) : `<table><thead><tr><th>Treliça</th><th class="num">Metros</th><th class="num">Barras de ${fN(barra, 0)} m (c/ perda ${fP(num(p.perdaCortePct))})</th></tr></thead><tbody>
        ${Object.keys(porTrelica).map(k => `<tr><td>${esc(k)}</td><td class="num">${fN(porTrelica[k])}</td>
          <td class="num">${Math.ceil(porTrelica[k] * (1 + num(p.perdaCortePct) / 100) / barra)}</td></tr>`).join('')}
      </tbody></table>`}
      <h2>Separação para carga</h2>
      <table><thead><tr><th>Item</th><th class="num">Quantidade</th><th>✓</th></tr></thead><tbody>
        ${c.enchimentos.map(e => `<tr><td>${esc(e.nome)}</td><td class="num">${fI(e.qtd)} ${e.unidade}</td><td>☐</td></tr>`).join('')}
      </tbody></table>
      <h2>Detalhe por ambiente</h2>
      <table><thead><tr><th>Ambiente</th><th>Vão × largura</th><th>Vigotas</th><th>Enchimento</th></tr></thead><tbody>
        ${c.ambientes.map(a => `<tr><td>${esc(a.nome)}</td><td>${fN(a.vao)} × ${fN(a.largura)} m</td>
          <td>${a.vigotas.map(v => `${v.qtd} × ${fN(v.comp)} m ${esc(v.codigo)}`).join('<br>')}</td>
          <td>${fI(a.enchQtd)} ${a.enchUnidade}</td></tr>`).join('')}
      </tbody></table>
      ${svgCroqui(c)}
      <div class="assin"><div>Produzido por</div><div>Conferido por</div></div>
    </div>`;
    imprimir(html, `Producao ${o.numero} - ${o.cliente.nome || 'cliente'}`);
  }

  function csvCel(v) {
    const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v === null || v === undefined ? '' : v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function baixarCsv(nome, linhas) {
    baixar(nome, '\ufeff' + linhas.map(l => l.map(csvCel).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
  }
  function baixarCsvProducao(o, c) {
    const linhas = [['Pedido', 'Cliente', 'Ambiente', 'Treliça', 'Armadura adicional', 'Comprimento (m)', 'Quantidade', 'Metros']];
    c.ambientes.forEach(a => a.vigotas.forEach(v => linhas.push([o.numero, o.cliente.nome, a.nome, v.codigo,
      v.armadura || '', v.comp, v.qtd, Calc.round(v.comp * v.qtd, 2)])));
    c.enchimentos.forEach(e => linhas.push([o.numero, o.cliente.nome, 'TOTAL', e.nome, '', '', e.qtd, e.unidade]));
    baixarCsv(`producao-${o.numero}.csv`, linhas);
  }

  /* ============================== Custos ============================== */
  const INSUMOS_BASE = ['cimento', 'areia', 'brita', 'aco'];

  function viewCustos() {
    const alertas = Calc.alertasReajuste(db);
    const ctx = Calc.preparar(db);
    const usados = new Set(db.trelicas.map(t => t.insumoId).concat(db.enchimentos.map(e => e.insumoId), INSUMOS_BASE));
    view.innerHTML = `
      <div class="card-head">
        <h1>Custos dos insumos</h1>
        <div class="acoes">
          <button type="button" class="btn btn-sm" data-acao="revisada">✓ Zerar alertas</button>
          <button type="button" class="btn btn-sm btn-primary" data-acao="add-insumo">+ Insumo</button>
        </div>
      </div>
      ${alertas.length ? `<div class="alerta"><b>⚠ ${alertas.length} insumo(s) subiram/caíram mais de ${fP(num(db.params.limiarReajustePct))}:</b>
        ${alertas.map(a => `${esc(a.insumo.nome)} (${a.variacaoPct > 0 ? '+' : ''}${fP(a.variacaoPct)})`).join(', ')}.
        <a href="#/painel">Ver impacto no Painel</a></div>` : ''}
      <section class="card">
        <p class="hint" style="margin:0 0 .6rem">Toque no preço em R$ à direita para atualizar (lajota por unidade = milheiro ÷ 1000; EPS por metro; treliça por barra).</p>
        <div class="insumos-lista">
          ${db.insumos.map(i => {
            const v = num(i.custoRevisao) > 0 ? (num(i.custo) / num(i.custoRevisao) - 1) * 100 : null;
            return `<div class="insumo-card" data-ins="${esc(i.id)}">
              <div class="ins-meta">
                <input class="ins-nome" data-k="nome" value="${esc(i.nome)}" aria-label="Nome do insumo">
                <div class="ins-sub">
                  <input class="ins-unid" data-k="unidade" value="${esc(i.unidade)}" aria-label="Unidade">
                  <span>· ${fD(i.atualizadoEm)}</span>
                  ${v !== null && Math.abs(v) > 0.05 ? `<span class="${v > 0 ? 'pos' : 'neg'}">${v > 0 ? '+' : ''}${fP(v)}</span>` : ''}
                </div>
              </div>
              <input class="ins-preco" data-k="custo" data-tipo="num" type="number" step="any" min="0" inputmode="decimal" value="${esc(i.custo)}" aria-label="Custo em reais">
              ${usados.has(i.id) ? '<span></span>' : '<button type="button" class="btn btn-icon btn-sm btn-vermelho" data-acao="del-insumo" title="Remover">✕</button>'}
            </div>`;
          }).join('')}
        </div>
      </section>

      <details class="card-acc">
        <summary>
          <div>
            <span class="acc-titulo">📄 Atualizar custos por Nota Fiscal (XML NF-e)</span>
            <span class="acc-sub">Importe o XML enviado pelo fornecedor para atualizar os preços automaticamente</span>
          </div>
        </summary>
        <div class="acc-body">
          <input type="file" id="nfe-file" accept=".xml,text/xml" multiple>
        </div>
      </details>

      <details class="card-acc">
        <summary>
          <div>
            <span class="acc-titulo">🧱 Custo calculado do concreto e das vigotas</span>
            <span class="acc-sub">Concreto: ${fR(ctx.custoConcretoM3)}/m³ · Veja o custo por metro de cada vigota</span>
          </div>
        </summary>
        <div class="acc-body">
          <div class="tabela-wrap"><table>
            <thead><tr><th>Treliça</th><th class="num">Treliça R$/m</th><th class="num">Vigota pronta R$/m</th></tr></thead>
            <tbody>${db.trelicas.map(t => `<tr><td>${esc(t.codigo)}</td><td class="num">${fR(ctx.custoTrelicaM(t.id))}</td>
              <td class="num"><b>${fR(ctx.custoVigotaM(t.id, 0))}</b></td></tr>`).join('')}</tbody>
          </table></div>
        </div>
      </details>

      <details class="card-acc">
        <summary>
          <div>
            <span class="acc-titulo">🕒 Histórico de alterações de custos (${db.historico.length})</span>
            <span class="acc-sub">Registro de reajustes manuais e notas fiscais</span>
          </div>
        </summary>
        <div class="acc-body">
          <div class="tabela-wrap"><table>
            <thead><tr><th>Data</th><th>Insumo</th><th class="num">Ant.</th><th class="num">Novo</th><th>Fonte</th></tr></thead>
            <tbody>${db.historico.slice(-100).reverse().map(h => {
              const i = insumoPorId(h.insumoId);
              return `<tr><td>${fD(h.data)}</td><td>${esc(i ? i.nome : h.insumoId)}</td><td class="num">${fR(num(h.anterior))}</td>
                <td class="num">${fR(num(h.custo))}</td><td>${esc(h.fonte)}</td></tr>`;
            }).join('') || '<tr><td colspan="5" class="muted">Sem alterações registradas.</td></tr>'}</tbody>
          </table></div>
        </div>
      </details>`;

    view.oninput = ev => {
      const el = ev.target;
      const tr = el.closest('[data-ins]');
      if (!tr || el.dataset.k === 'custo') return;
      insumoPorId(tr.dataset.ins)[el.dataset.k] = el.value;
      persistir();
    };
    view.onchange = ev => {
      const el = ev.target;
      if (el.id === 'nfe-file') { importarNfe(Array.from(el.files)); return; }
      const tr = el.closest('[data-ins]');
      if (!tr || el.dataset.k !== 'custo') return;
      atualizarCusto(insumoPorId(tr.dataset.ins), num(el.value), 'manual');
      persistir(true);
      viewCustos();
    };
    view.onclick = async ev => {
      const b = ev.target.closest('[data-acao]');
      if (!b) return;
      if (b.dataset.acao === 'add-insumo') {
        db.insumos.push({ id: Store.uid('ins'), nome: 'Novo insumo', unidade: 'un', custo: 0, atualizadoEm: Store.hoje(), custoRevisao: 0 });
      } else if (b.dataset.acao === 'del-insumo') {
        const id = b.closest('[data-ins]').dataset.ins;
        if (!(await confirmar('Remover este insumo?', 'Remover', 'btn-vermelho'))) return;
        db.insumos = db.insumos.filter(i => i.id !== id);
      } else if (b.dataset.acao === 'revisada') {
        if (!(await confirmar('Confirma que a tabela de preços por m² foi revisada com os custos atuais? Os alertas de variação serão zerados.'))) return;
        db.insumos.forEach(i => { i.custoRevisao = num(i.custo); });
        db.ultimaRevisaoTabela = Store.hoje();
        toast('Tabela marcada como revisada.');
      } else return;
      persistir(true);
      viewCustos();
    };
  }

  function atualizarCusto(ins, novo, fonte, data) {
    if (!ins) return;
    const anterior = num(ins.custo);
    if (Math.abs(anterior - novo) < 1e-9) return;
    ins.custo = Calc.round(novo, 4);
    ins.atualizadoEm = data || Store.hoje();
    if (!(num(ins.custoRevisao) > 0)) ins.custoRevisao = ins.custo;
    db.historico.push({ data: ins.atualizadoEm, insumoId: ins.id, anterior, custo: ins.custo, fonte });
  }

  function sugerirInsumo(texto) {
    const tok = s => semAcento(s).split(/[^a-z0-9]+/).filter(t => t.length >= 2);
    const alvo = new Set(tok(texto));
    let melhor = null, score = 0;
    db.insumos.forEach(i => {
      const t = tok(i.nome);
      if (!t.length) return;
      const s = t.filter(x => alvo.has(x)).length / t.length;
      if (s > score) { score = s; melhor = i; }
    });
    return score >= 0.5 ? melhor : null;
  }

  async function importarNfe(arquivos) {
    const itens = [];
    const erros = [];
    for (const f of arquivos) {
      try {
        const xml = new DOMParser().parseFromString(await f.text(), 'application/xml');
        if (xml.getElementsByTagName('parsererror').length) throw new Error('XML inválido');
        const byTag = (el, tag) => (el ? el.getElementsByTagNameNS('*', tag) : []);
        const g = (el, tag) => { const x = byTag(el, tag)[0]; return x ? x.textContent.trim() : ''; };
        const emit = byTag(xml, 'emit')[0];
        const cnpj = g(emit, 'CNPJ') || g(emit, 'CPF');
        const fornecedor = g(emit, 'xNome');
        const data = (g(xml, 'dhEmi') || g(xml, 'dEmi')).slice(0, 10) || Store.hoje();
        const nNF = g(xml, 'nNF');
        const dets = byTag(xml, 'det');
        if (!dets.length) throw new Error('nenhum produto encontrado');
        for (const det of Array.from(dets)) {
          const prod = byTag(det, 'prod')[0];
          if (!prod) continue;
          itens.push({ cnpj, fornecedor, data, nNF, cProd: g(prod, 'cProd'), xProd: g(prod, 'xProd'),
            uCom: g(prod, 'uCom'), qCom: num(g(prod, 'qCom')), vUnCom: num(g(prod, 'vUnCom')) });
        }
      } catch (e) {
        erros.push(`${f.name}: ${e.message}`);
      }
    }
    $('#nfe-file').value = '';
    if (!itens.length) { toast('Nenhum item lido. ' + erros.join(' | ')); return; }
    itens.sort((a, b) => a.data.localeCompare(b.data));
    const opts = sel => `<option value="">— ignorar —</option>` + db.insumos.map(i =>
      `<option value="${esc(i.id)}" ${sel === i.id ? 'selected' : ''}>${esc(i.nome)} (${esc(i.unidade)})</option>`).join('');
    const linhas = itens.map((it, k) => {
      const mapa = db.mapaNfe[`${it.cnpj}|${it.cProd}`];
      const sug = mapa ? mapa.insumoId : (sugerirInsumo(it.xProd) || {}).id;
      return `<tr><td><b>${esc(it.xProd)}</b><br><small>${esc(it.fornecedor)} · NF ${esc(it.nNF)} · ${fD(it.data)}</small></td>
        <td class="num">${fR(it.vUnCom)}<br><small>/${esc(it.uCom)}</small></td>
        <td><select name="ins_${k}">${opts(sug)}</select></td>
        <td><input name="fat_${k}" type="number" step="any" min="0" value="${mapa ? mapa.fator : 1}" style="width:80px"></td></tr>`;
    }).join('');
    const r = await modal(`<h2>Importar ${itens.length} item(ns) de NF-e</h2>
      ${erros.length ? `<div class="avisos">${erros.map(esc).join('<br>')}</div>` : ''}
      <p class="hint">Fator converte a unidade da nota para a unidade do insumo (ex.: nota em kg e insumo em saco de 50 kg → fator 50; nota por milheiro e insumo por unidade → fator 0,001).</p>
      <div class="tabela-wrap"><table class="edit"><thead><tr><th>Produto</th><th class="num">Valor unit.</th><th>Insumo</th><th>Fator</th></tr></thead>
      <tbody>${linhas}</tbody></table></div>`, 'Aplicar custos', 'btn-primary', true);
    if (!r) return;
    let n = 0;
    itens.forEach((it, k) => {
      const insId = r['ins_' + k];
      if (!insId) return;
      const fator = num(r['fat_' + k]) || 1;
      db.mapaNfe[`${it.cnpj}|${it.cProd}`] = { insumoId: insId, fator };
      atualizarCusto(insumoPorId(insId), it.vUnCom * fator, `NF-e ${it.nNF} ${it.fornecedor}`.trim(), it.data);
      n++;
    });
    persistir(true);
    toast(`${n} custo(s) atualizado(s) a partir das notas.`);
    viewCustos();
  }

  /* ============================== Painel ============================== */
  function noPeriodo(dataIso, periodo) {
    if (periodo === 'tudo') return true;
    const d = new Date((dataIso || '1970-01-01') + 'T12:00:00');
    const h = new Date();
    if (periodo === 'mes') return d.getFullYear() === h.getFullYear() && d.getMonth() === h.getMonth();
    if (periodo === 'mespassado') {
      const m = new Date(h.getFullYear(), h.getMonth() - 1, 1);
      return d.getFullYear() === m.getFullYear() && d.getMonth() === m.getMonth();
    }
    if (periodo === '90') return (h - d) / 864e5 <= 90;
    if (periodo === 'ano') return d.getFullYear() === h.getFullYear();
    return true;
  }

  function viewPainel() {
    const p = db.params;
    const tx = (num(p.impostosPct) + num(p.comissaoPct)) / 100;
    const orcs = db.orcamentos.filter(o => noPeriodo(o.data, ui.periodo));
    const cont = s => orcs.filter(o => o.status === s).length;
    const fechados = orcs.filter(o => o.status === 'fechado').map(o => ({ o, c: calcDe(o) }));
    const fat = fechados.reduce((s, x) => s + x.c.precoFinal, 0);
    const custo = fechados.reduce((s, x) => s + x.c.custoDireto, 0);
    const area = fechados.reduce((s, x) => s + x.c.areaLiquida, 0);
    const lucro = fat * (1 - tx) - custo;
    const nEnv = cont('enviado'), nFec = cont('fechado'), nPer = cont('perdido');
    const conv = nEnv + nFec + nPer > 0 ? (nFec / (nEnv + nFec + nPer)) * 100 : null;

    const motivos = {};
    orcs.filter(o => o.status === 'perdido').forEach(o => { motivos[o.motivoPerda || 'Sem motivo'] = (motivos[o.motivoPerda || 'Sem motivo'] || 0) + 1; });
    const maxMot = Math.max(1, ...Object.values(motivos));

    const abertosRuins = db.orcamentos.filter(o => o.status === 'enviado')
      .map(o => ({ o, c: Calc.calcOrcamento(db, o) }))
      .filter(x => x.c.semaforo === 'vermelho');
    const alertas = Calc.alertasReajuste(db);
    const analise = Calc.analisarTabela(db);

    view.innerHTML = `
      <div class="card-head"><h1>Painel</h1>
        <select id="periodo" style="width:auto">
          ${[['mes', 'Este mês'], ['mespassado', 'Mês passado'], ['90', 'Últimos 90 dias'], ['ano', 'Este ano'], ['tudo', 'Tudo']]
            .map(([v, l]) => `<option value="${v}" ${ui.periodo === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></div>
      <div class="kpis">
        <div class="kpi"><small>Orçamentos</small><strong>${orcs.length}</strong></div>
        <div class="kpi"><small>Fechados / perdidos / abertos</small><strong>${nFec} / ${nPer} / ${nEnv}</strong></div>
        <div class="kpi"><small>Conversão</small><strong>${fP(conv)}</strong></div>
        <div class="kpi"><small>Faturamento fechado</small><strong>${fR(fat)}</strong></div>
        <div class="kpi"><small>Área vendida</small><strong>${fN(area)} m²</strong></div>
        <div class="kpi"><small>Preço médio</small><strong>${area > 0 ? fR(fat / area) : '—'}/m²</strong></div>
        <div class="kpi"><small>Margem real média</small><strong>${fat > 0 ? fP((lucro / fat) * 100) : '—'}</strong></div>
        <div class="kpi"><small>Lucro líquido estimado</small><strong>${fat > 0 ? fR(lucro) : '—'}</strong></div>
      </div>
      ${alertas.length ? `<div class="alerta"><b>⚠ Custos mudaram desde a última revisão da tabela:</b>
        ${alertas.map(a => `${esc(a.insumo.nome)} (${a.variacaoPct > 0 ? '+' : ''}${fP(a.variacaoPct)})`).join(', ')}.
        <a href="#/custos">Ver custos</a></div>` : ''}
      ${abertosRuins.length ? `<section class="card"><h2>Propostas em aberto abaixo da margem mínima (custo de hoje)</h2>
        ${abertosRuins.map(x => `<div class="linha"><a href="#/orc/${x.o.id}">Nº ${esc(x.o.numero)} – ${esc(x.o.cliente.nome || '(sem nome)')}</a>
          <span><span class="dot dot-vermelho"></span> ${fP(x.c.margemPct)} · ${fR(x.c.precoFinal)}</span></div>`).join('')}
      </section>` : ''}
      <section class="card">
        <h2>Tabela de preço × custo real</h2>
        <p class="hint">Referência: ambiente de ${fN(num(p.refVaoM))} × ${fN(num(p.refLarguraM))} m, ${rotuloSc(num(p.refSobrecarga))}, sem frete. Ajuste em Config.</p>
        <div class="tabela-wrap"><table>
          <thead><tr><th>Laje</th><th class="num">Custo/m²</th><th class="num">Mínimo/m²</th><th class="num">Sugerido/m²</th><th class="num">Tabela/m²</th><th class="num">Margem na tabela</th></tr></thead>
          <tbody>${analise.map(a => `<tr>
            <td>${esc(a.enchimento.nome)}</td>
            ${a.valido ? `<td class="num">${fR(a.custoM2)}</td><td class="num">${fR(a.minM2)}</td><td class="num"><b>${fR(a.sugM2)}</b></td>
            <td class="num">${a.precoTabelaM2 > 0 ? fR(a.precoTabelaM2) : '—'}</td>
            <td class="num"><span class="dot dot-${a.semaforo}"></span> ${fP(a.margemPct)}</td>`
              : `<td colspan="5" class="muted">Sem linha na tabela de vãos para a referência</td>`}
          </tr>`).join('')}</tbody>
        </table></div>
      </section>
      <section class="card">
        <h2>Motivos de perda</h2>
        ${Object.keys(motivos).length ? Object.entries(motivos).sort((a, b) => b[1] - a[1]).map(([m, q]) => `
          <div style="margin-bottom:.5rem"><div class="linha" style="border:0"><span>${esc(m)}</span><b>${q}</b></div>
          <div class="barra"><span style="width:${(q / maxMot) * 100}%"></span></div></div>`).join('')
          : '<p class="muted">Nenhuma perda registrada no período.</p>'}
      </section>
      <section class="card">
        <h2>Vendas fechadas no período</h2>
        ${fechados.length ? `<div class="tabela-wrap"><table>
          <thead><tr><th>Nº</th><th>Cliente</th><th class="num">m²</th><th class="num">Valor</th><th class="num">R$/m²</th><th class="num">Margem</th></tr></thead>
          <tbody>${fechados.map(x => `<tr><td><a href="#/orc/${x.o.id}">${esc(x.o.numero)}</a></td><td>${esc(x.o.cliente.nome)}</td>
            <td class="num">${fN(x.c.areaLiquida)}</td><td class="num">${fR(x.c.precoFinal)}</td><td class="num">${fR(x.c.precoM2)}</td>
            <td class="num"><span class="dot dot-${x.c.semaforo}"></span> ${fP(x.c.margemPct)}</td></tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted">Nenhuma venda fechada no período.</p>'}
        <div class="info" style="margin-top:.8rem"><b>Raio-x de margem das vendas passadas:</b> crie um orçamento com as medidas de uma venda antiga,
          ajuste a data, informe o valor cobrado em “Preço final manual” e marque como <b>Fechou</b>. A margem real aparece aqui.</div>
      </section>`;

    $('#periodo').onchange = e => { ui.periodo = e.target.value; viewPainel(); };
  }

  /* ============================== Configurações ============================== */
  const PARAMS = [
    { titulo: 'Dados da fábrica (proposta e origem do frete)', campos: [
      ['fabricaNome', 'Nome da fábrica', 'text'], ['fabricaTelefone', 'Telefone / WhatsApp', 'text'],
      ['fabricaEndereco', 'Endereço (rua, nº e bairro)', 'text'], ['fabricaCidade', 'Cidade - UF', 'text'],
      ['fabricaCep', 'CEP da fábrica', 'text'], ['fabricaDoc', 'CNPJ / documento', 'text'],
      ['fabricaLat', 'Latitude da fábrica (GPS)', 'num', 'Usada no cálculo automático de rota.'],
      ['fabricaLon', 'Longitude da fábrica (GPS)', 'num', 'Ex.: Barigui/Araucária = -25,5280 e -49,3525.']] },
    { titulo: '🚚 Frete e frota', campos: [
      ['freteModo', 'Modo de cálculo do frete', 'select', 'No modo por faixas, distâncias acima da última faixa usam o cálculo por km.', [
        ['por_km', 'Por km rodado + taxa fixa de saída'],
        ['faixas', 'Tabela por faixas de distância (km)']]],
      ['freteTaxaSaida', 'Taxa fixa de saída por viagem (R$)', 'num', 'Custo fixo de carregamento/saída somado aos km.'],
      ['freteRsKm', 'Valor por km rodado (R$/km)', 'num'],
      ['freteMinimo', 'Frete mínimo por viagem (R$)', 'num'],
      ['freteIdaVolta', 'Multiplicar distância por 2 (ida e volta)', 'bool'],
      ['caminhaoCapacidadeKg', 'Capacidade máxima do caminhão (kg)', 'num', 'Define quantas viagens o pedido exige pelo peso total.'],
      ['caminhaoCompMaxM', 'Comprimento máx. de vigota no caminhão (m)', 'num', 'Gera alerta se uma vigota passar desse limite.'],
      ['taxaMunckPadrao', 'Adicional de descarga c/ Munck por viagem (R$)', 'num']] },
    { titulo: 'Regras de cálculo da laje', campos: [
      ['capaCm', 'Capa de concreto (cm)', 'num', 'Somada à altura do enchimento = altura da laje.'],
      ['apoioCm', 'Apoio da vigota por lado (cm)', 'num', 'Comprimento da vigota = vão + 2 × apoio.'],
      ['arredondamentoCm', 'Arredondar comprimento a cada (cm)', 'num'],
      ['modoBorda', 'Contagem de vigotas nas bordas', 'select', 'Confira com a prática da fábrica.', [
        ['simples', 'Simples: nº vigotas = largura ÷ intereixo'],
        ['enchimento', 'Começa e termina com enchimento (E V E … E)'],
        ['vigota', 'Começa e termina com vigota (V E V … V)']]],
      ['areaIncluiApoio', 'Área de venda inclui os apoios', 'bool']] },
    { titulo: 'Produção da vigota (custo)', campos: [
      ['comprimentoBarraM', 'Comprimento da barra de treliça (m)', 'num'],
      ['perdaCortePct', 'Perda de corte de treliça/aço (%)', 'num'],
      ['sapataLarguraCm', 'Largura da sapata (cm)', 'num'], ['sapataAlturaCm', 'Altura da sapata (cm)', 'num'],
      ['perdaConcretoPct', 'Perda de concreto (%)', 'num'],
      ['cimentoKgM3', 'Cimento por m³ de concreto (kg)', 'num'], ['kgPorSaco', 'kg por saco de cimento', 'num'],
      ['areiaM3M3', 'Areia por m³ de concreto (m³)', 'num'], ['britaM3M3', 'Brita por m³ de concreto (m³)', 'num'],
      ['maoObraRsM', 'Mão de obra por metro de vigota (R$)', 'num'],
      ['custoFixoRsM2', 'Custo fixo rateado por m² (R$)', 'num', 'Custos fixos do mês ÷ m² vendidos no mês.']] },
    { titulo: 'Comercial', campos: [
      ['impostosPct', 'Impostos sobre a venda (%)', 'num', 'Ex.: alíquota do Simples Nacional.'],
      ['comissaoPct', 'Comissão (%)', 'num'],
      ['margemAlvoPct', 'Margem líquida alvo (%)', 'num'], ['margemMinimaPct', 'Margem líquida mínima (%)', 'num'],
      ['validadeDias', 'Validade da proposta (dias)', 'num'],
      ['limiarReajustePct', 'Alerta de reajuste quando custo variar (%)', 'num']] },
    { titulo: 'Escoramento e referência do painel', campos: [
      ['escoraEspLinhasM', 'Distância entre linhas de escora (m)', 'num'],
      ['escoraEspNaLinhaM', 'Distância entre escoras na linha (m)', 'num'],
      ['refVaoM', 'Referência: vão (m)', 'num'], ['refLarguraM', 'Referência: largura (m)', 'num'],
      ['refSobrecarga', 'Referência: sobrecarga (kN/m²)', 'num']] },
    { titulo: 'Textos da proposta', campos: [
      ['condicoes', 'Condições comerciais', 'textarea'], ['observacoesTecnicas', 'Observações técnicas', 'textarea']] }
  ];

  function htmlParam([k, l, t, hint, opts]) {
    const v = db.params[k];
    if (t === 'bool') return `<label class="campo check"><input type="checkbox" data-p="${k}" ${v ? 'checked' : ''}> ${l}</label>`;
    if (t === 'textarea') return campo(l, `<textarea data-p="${k}" rows="4">${esc(v)}</textarea>`, hint);
    if (t === 'select') return campo(l, `<select data-p="${k}">${opts.map(([ov, ol]) => `<option value="${ov}" ${v === ov ? 'selected' : ''}>${ol}</option>`).join('')}</select>`, hint);
    if (t === 'num') {
      const aceitaNeg = k === 'fabricaLat' || k === 'fabricaLon';
      return campo(l, `<input data-p="${k}" data-tipo="num" type="number" step="any" ${aceitaNeg ? '' : 'inputmode="decimal"'} value="${esc(v)}">`, hint);
    }
    return campo(l, `<input data-p="${k}" value="${esc(v)}">`, hint);
  }

  const COLS = {
    enchimentos: () => [
      { k: 'nome', l: 'Nome' },
      { k: 'tipo', l: 'Tipo', t: 'select', opts: [['ceramica', 'Cerâmica'], ['eps', 'EPS']] },
      { k: 'alturaCm', l: 'Altura (cm)', t: 'num' }, { k: 'larguraCm', l: 'Largura (cm)', t: 'num' },
      { k: 'comprimentoCm', l: 'Compr. (cm)', t: 'num' }, { k: 'intereixoCm', l: 'Intereixo (cm)', t: 'num' },
      { k: 'perdaPct', l: 'Perda (%)', t: 'num' }, { k: 'consumoCapaM3M2', l: 'Capa (m³/m²)', t: 'num' },
      { k: 'pesoKg', l: 'Peso unit. (kg)', t: 'num' },
      { k: 'insumoId', l: 'Insumo (custo)', t: 'select', opts: db.insumos.map(i => [i.id, i.nome]) },
      { k: 'precoTabelaM2', l: 'Tabela R$/m²', t: 'num' }],
    faixasFrete: () => [
      { k: 'ateKm', l: 'Até distância de ida (km)', t: 'num' },
      { k: 'valorViagem', l: 'Valor por viagem (R$)', t: 'num' },
      { k: 'descricao', l: 'Bairros / municípios de referência' }],
    trelicas: () => [
      { k: 'codigo', l: 'Código' }, { k: 'alturaCm', l: 'Altura (cm)', t: 'num' }, { k: 'kgM', l: 'kg/m', t: 'num' },
      { k: 'insumoId', l: 'Insumo (custo)', t: 'select', opts: db.insumos.map(i => [i.id, i.nome]) }],
    vaos: () => [
      { k: 'enchimentoId', l: 'Enchimento', t: 'select', opts: db.enchimentos.map(e => [e.id, e.nome]) },
      { k: 'sobrecarga', l: 'Sobrecarga (kN/m²)', t: 'num' }, { k: 'vaoMax', l: 'Vão máx. (m)', t: 'num' },
      { k: 'trelicaId', l: 'Treliça', t: 'select', opts: db.trelicas.map(t => [t.id, t.codigo]) },
      { k: 'acoKgM', l: 'Aço adic. (kg/m)', t: 'num' }, { k: 'armadura', l: 'Armadura adicional' }]
  };
  const NOVA_LINHA = {
    enchimentos: () => ({ id: Store.uid('e'), nome: 'Novo enchimento', tipo: 'ceramica', alturaCm: 8, larguraCm: 30,
      comprimentoCm: 20, intereixoCm: 42, perdaPct: 5, consumoCapaM3M2: 0.055, pesoKg: 2.4, insumoId: '', precoTabelaM2: 0 }),
    faixasFrete: () => ({ id: Store.uid('fx'), ateKm: 15, valorViagem: 150, descricao: '' }),
    trelicas: () => ({ id: Store.uid('t'), codigo: 'TR', alturaCm: 8, kgM: 0.7, insumoId: '' }),
    vaos: () => ({ id: Store.uid('v'), enchimentoId: (db.enchimentos[0] || {}).id || '', sobrecarga: 2, vaoMax: 4,
      trelicaId: (db.trelicas[0] || {}).id || '', acoKgM: 0, armadura: '—' })
  };

  function tabelaEditavel(colecao) {
    const cols = COLS[colecao]();
    const cel = (c, v) => {
      if (c.t === 'select') {
        return `<select data-k="${c.k}"><option value="">—</option>${c.opts.map(([ov, ol]) =>
          `<option value="${esc(ov)}" ${ov === v ? 'selected' : ''}>${esc(ol)}</option>`).join('')}</select>`;
      }
      if (c.t === 'num') return `<input data-k="${c.k}" data-tipo="num" type="number" step="any" inputmode="decimal" value="${esc(v)}">`;
      return `<input data-k="${c.k}" value="${esc(v)}">`;
    };
    return `<div class="tabela-wrap"><table class="edit" data-colecao="${colecao}">
      <thead><tr>${cols.map(c => `<th>${c.l}</th>`).join('')}<th></th></tr></thead>
      <tbody>${db[colecao].map((r, i) => `<tr data-i="${i}">${cols.map(c => `<td>${cel(c, r[c.k])}</td>`).join('')}
        <td><button class="btn btn-icon btn-sm btn-vermelho" data-acao="del-row" title="Remover">✕</button></td></tr>`).join('')}</tbody>
    </table></div>
    <button class="btn btn-sm" data-acao="add-row" data-colecao="${colecao}" style="margin-top:.5rem">+ Linha</button>`;
  }

  function htmlAccConfig(id, titulo, sub, corpoHtml) {
    const aberto = ui.accConfig.has(id) ? 'open' : '';
    return `<details class="card-acc" data-acc="${id}" ${aberto}>
      <summary><div><span class="acc-titulo">${titulo}</span><span class="acc-sub">${sub}</span></div></summary>
      <div class="acc-body">${corpoHtml}</div>
    </details>`;
  }

  function viewConfig() {
    const iaCfg = IA.getConfig();
    const p = db.params;
    const grupo = idx => `<div class="grid g2 g2-stack">${PARAMS[idx].campos.map(htmlParam).join('')}</div>`;

    view.innerHTML = `
      <h1>Configurações</h1>
      <p class="hint" style="margin:-.3rem 0 .75rem">Toque em qualquer seção abaixo para abrir e ajustar.</p>

      ${htmlAccConfig('ia', '🤖 Leitura de planta com IA (Google Gemini)',
        iaCfg.apiKey ? `✓ Chave ativa neste aparelho · Modelo: ${esc(iaCfg.modelo)}` : 'Sem chave configurada — toque para ativar',
        `<p class="muted" style="margin-top:0">A chave fica salva <b>apenas neste aparelho</b> (não entra nos arquivos de backup).</p>
        <div class="grid g2 g2-stack">
          ${campo('Chave da API Google Gemini (API Key)', `<input id="ia-key" type="password" value="${esc(iaCfg.apiKey)}" placeholder="AIza..." autocomplete="off">`,
            'Gere grátis em aistudio.google.com/apikey')}
          ${campo('Modelo Gemini', `<input id="ia-model" value="${esc(iaCfg.modelo)}" placeholder="gemini-3.5-flash-lite">`)}
        </div>
        <div class="acoes" style="margin-top:.6rem">
          <button type="button" class="btn btn-sm btn-primary" data-acao="salvar-ia">Salvar IA</button>
          <button type="button" class="btn btn-sm" data-acao="testar-ia">🔍 Testar chave e listar modelos</button>
          <button type="button" class="btn btn-sm" data-acao="ver-ia">Mostrar chave</button>
          ${iaCfg.apiKey ? '<button type="button" class="btn btn-sm btn-vermelho" data-acao="limpar-ia">Remover chave</button>' : ''}
        </div>
        <div id="ia-modelos-lista" style="margin-top:.5rem"></div>`
      )}

      ${htmlAccConfig('fabrica', '🏭 Dados da fábrica',
        `${esc(p.fabricaNome)} · ${esc(p.fabricaCidade)}`,
        `${grupo(0)}
        <div class="acoes" style="margin-top:.6rem">
          <button type="button" class="btn btn-sm" data-acao="geocod-fabrica">📍 Atualizar GPS pelo endereço da fábrica</button>
        </div>`
      )}

      ${htmlAccConfig('frete', '🚚 Frete e caminhão',
        `${p.freteModo === 'faixas' ? 'Tabela por faixas de km' : `${fR(num(p.freteRsKm))}/km · mín. ${fR(num(p.freteMinimo))}`} · Caminhão até ${fI(num(p.caminhaoCapacidadeKg))} kg`,
        `${grupo(1)}
        <hr>
        <h3>Tabela de faixas de frete (usada quando o modo é "Tabela por faixas")</h3>
        <p class="hint">Acima da última faixa, o sistema cobra automaticamente pelo R$/km.</p>
        ${tabelaEditavel('faixasFrete')}`
      )}

      ${htmlAccConfig('comercial', '💰 Impostos, margens e textos da proposta',
        `Impostos ${fP(num(p.impostosPct))} · Margem alvo ${fP(num(p.margemAlvoPct))} (mín. ${fP(num(p.margemMinimaPct))})`,
        `${grupo(4)}<hr><h3>Textos que saem no PDF da proposta</h3>${grupo(6)}`
      )}

      ${htmlAccConfig('calculo', '📐 Regras de cálculo e produção da vigota',
        `Capa ${fN(num(p.capaCm), 0)} cm · Apoio ${fN(num(p.apoioCm), 0)} cm · Barra ${fN(num(p.comprimentoBarraM), 0)} m`,
        `<h3>Geometria da laje</h3>${grupo(2)}<hr><h3>Traço e custo da vigota</h3>${grupo(3)}<hr><h3>Escoramento e referência</h3>${grupo(5)}`
      )}

      ${htmlAccConfig('catalogo', '📊 Catálogo técnico (Tabela de vãos, Enchimentos e Treliças)',
        `${db.enchimentos.length} tipos de laje · ${db.trelicas.length} treliças · ${db.vaos.length} linhas na tabela de vãos`,
        `<div class="alerta">⚠ Substitua a tabela de vãos de exemplo pela tabela real do fornecedor/engenheiro antes de usar em obras reais.</div>
        <h3>1. Enchimentos (lajotas / EPS) e preço de tabela por m²</h3>
        ${tabelaEditavel('enchimentos')}
        <hr>
        <h3>2. Treliças</h3>
        ${tabelaEditavel('trelicas')}
        <hr>
        <h3>3. Tabela de vãos máximos</h3>
        ${tabelaEditavel('vaos')}
        <div class="acoes" style="margin-top:.6rem">
          <button type="button" class="btn btn-sm" data-acao="exp-vaos">Exportar vãos (CSV)</button>
          <label class="btn btn-sm">Importar vãos (CSV)<input type="file" id="imp-vaos" accept=".csv,text/csv" hidden></label>
        </div>`
      )}

      <section class="card">
        <h2>💾 Backup dos dados</h2>
        <p class="muted" style="margin-top:0">Os dados ficam salvos neste aparelho. Último backup: <b>${db.ultimoBackup ? fD(db.ultimoBackup) : 'nunca'}</b>.</p>
        <div class="cta-duplo">
          <button type="button" class="btn btn-primary" data-acao="exportar">💾 Exportar backup</button>
          <label class="btn">📂 Importar backup<input type="file" id="imp-backup" accept=".json,application/json" hidden></label>
        </div>
        <button type="button" class="btn btn-sm btn-vermelho" data-acao="reset">Restaurar dados de exemplo</button>
      </section>`;

    view.oninput = ev => {
      const el = ev.target;
      if (el.dataset.p) {
        db.params[el.dataset.p] = lerValor(el);
        if (el.dataset.p === 'fabricaNome') $('#brand-fabrica').textContent = el.value;
        persistir();
        return;
      }
      const tb = el.closest('table[data-colecao]');
      if (tb && el.dataset.k) {
        const linha = db[tb.dataset.colecao][Number(el.closest('tr').dataset.i)];
        linha[el.dataset.k] = lerValor(el);
        persistir();
      }
    };
    view.onchange = async ev => {
      const el = ev.target;
      if (el.id === 'imp-backup' && el.files[0]) await importarBackup(el.files[0]);
      if (el.id === 'imp-vaos' && el.files[0]) await importarVaos(el.files[0]);
      // Só re-renderiza quando muda o nome/código exibido nos selects de outras tabelas (preserva foco do Tab)
      if ((el.dataset.k === 'nome' || el.dataset.k === 'codigo') &&
          (el.closest('table[data-colecao="enchimentos"]') || el.closest('table[data-colecao="trelicas"]'))) {
        viewConfigManterScroll();
      }
    };
    view.onclick = async ev => {
      const b = ev.target.closest('[data-acao]');
      if (!b) return;
      const acao = b.dataset.acao;
      if (acao === 'salvar-ia') {
        IA.setConfig($('#ia-key').value, $('#ia-model').value);
        toast('Configuração de IA salva neste aparelho.');
        viewConfigManterScroll();
        return;
      } else if (acao === 'testar-ia') {
        const chave = $('#ia-key').value.trim();
        const box = $('#ia-modelos-lista');
        if (!chave) { toast('Cole a chave da API Gemini primeiro.'); return; }
        box.innerHTML = '<span class="muted">Consultando modelos ativos na sua chave…</span>';
        try {
          const lista = await IA.listarModelosDisponiveis(chave);
          IA.setConfig(chave, $('#ia-model').value);
          if (!lista.length) {
            box.innerHTML = '<div class="avisos">Chave válida, mas nenhum modelo compatível foi listado.</div>';
            return;
          }
          box.innerHTML = `<div class="info" style="margin:0"><b>✓ Chave válida!</b> Toque em um modelo disponível para selecioná-lo:<div class="acoes" style="margin-top:.4rem">
            ${lista.map(m => `<button type="button" class="chip ${m === $('#ia-model').value.trim() ? 'ativo' : ''}" data-acao="usar-modelo-ia" data-modelo="${esc(m)}">${esc(m)}</button>`).join('')}
          </div></div>`;
        } catch (e) {
          box.innerHTML = `<div class="alerta" style="margin:0">Falha ao validar chave: ${esc(e.message)}</div>`;
        }
        return;
      } else if (acao === 'usar-modelo-ia') {
        const m = b.dataset.modelo;
        $('#ia-model').value = m;
        IA.setConfig($('#ia-key').value, m);
        toast(`Modelo alterado para ${m}`);
        $$('[data-acao="usar-modelo-ia"]').forEach(ch => ch.classList.toggle('ativo', ch.dataset.modelo === m));
        return;
      } else if (acao === 'ver-ia') {
        const inp = $('#ia-key');
        inp.type = inp.type === 'password' ? 'text' : 'password';
        return;
      } else if (acao === 'limpar-ia') {
        IA.setConfig('', IA.MODELO_PADRAO);
        toast('Chave removida deste aparelho.');
        viewConfigManterScroll();
        return;
      } else if (acao === 'geocod-fabrica') {
        const q = [db.params.fabricaEndereco, db.params.fabricaCidade, 'Brasil'].filter(Boolean).join(', ');
        toast('Buscando coordenadas da fábrica…');
        const g = await Frete.geocodificarQuery(q).catch(() => null);
        if (!g) { toast('Não foi possível localizar o endereço da fábrica.'); return; }
        db.params.fabricaLat = Calc.round(g.lat, 5);
        db.params.fabricaLon = Calc.round(g.lon, 5);
        persistir(true);
        toast(`GPS atualizado: ${db.params.fabricaLat}, ${db.params.fabricaLon}`);
        viewConfigManterScroll();
        return;
      } else if (acao === 'add-row') {
        db[b.dataset.colecao].push(NOVA_LINHA[b.dataset.colecao]());
      } else if (acao === 'del-row') {
        const col = b.closest('table[data-colecao]').dataset.colecao;
        const i = Number(b.closest('tr').dataset.i);
        if (!(await confirmar('Remover esta linha?', 'Remover', 'btn-vermelho'))) return;
        db[col].splice(i, 1);
      } else if (acao === 'exportar') {
        db.ultimoBackup = new Date().toISOString();
        persistir(true);
        baixar(`orcador-backup-${Store.hoje()}.json`, JSON.stringify(db, null, 1), 'application/json');
        toast('Backup exportado.');
      } else if (acao === 'reset') {
        if (!(await confirmar('Apagar <b>todos</b> os dados (orçamentos, custos, tabelas) e voltar aos dados de exemplo? Exporte um backup antes.', 'Apagar tudo', 'btn-vermelho'))) return;
        db = Store.padrao();
        toast('Dados de exemplo restaurados.');
      } else if (acao === 'exp-vaos') {
        exportarVaos();
        return;
      } else return;
      persistir(true);
      viewConfigManterScroll();
    };
  }
  function viewConfigManterScroll() {
    const y = window.scrollY;
    ui.accConfig = new Set($$('details.card-acc[open]', view).map(d => d.dataset.acc));
    viewConfig();
    window.scrollTo(0, y);
  }

  async function importarBackup(arquivo) {
    try {
      const dados = JSON.parse(await arquivo.text());
      if (!dados || !Array.isArray(dados.orcamentos)) throw new Error('arquivo não parece um backup do orçador');
      if (!(await confirmar(`Substituir os dados atuais pelo backup com <b>${dados.orcamentos.length}</b> orçamento(s)?`, 'Substituir', 'btn-vermelho'))) return;
      db = Store.normalizar(dados);
      persistir(true);
      toast('Backup importado.');
      render();
    } catch (e) {
      toast('Falha ao importar: ' + e.message);
    }
  }

  function exportarVaos() {
    const linhas = [['enchimento', 'sobrecarga', 'vao_max', 'trelica', 'aco_kg_m', 'armadura']];
    db.vaos.forEach(v => {
      const e = enchPorId(v.enchimentoId);
      const t = db.trelicas.find(x => x.id === v.trelicaId);
      linhas.push([e ? e.nome : v.enchimentoId, num(v.sobrecarga), num(v.vaoMax), t ? t.codigo : v.trelicaId, num(v.acoKgM), v.armadura || '']);
    });
    baixarCsv('tabela-vaos.csv', linhas);
  }

  function parseCsvLinha(linha, sep) {
    const res = [];
    let atual = '';
    let emAspas = false;
    for (let i = 0; i < linha.length; i++) {
      const ch = linha[i];
      if (ch === '"') {
        if (emAspas && linha[i + 1] === '"') { atual += '"'; i++; }
        else emAspas = !emAspas;
      } else if (ch === sep && !emAspas) {
        res.push(atual.trim());
        atual = '';
      } else {
        atual += ch;
      }
    }
    res.push(atual.trim());
    return res;
  }

  async function importarVaos(arquivo) {
    const texto = (await arquivo.text()).replace(/^\ufeff/, '');
    const linhas = texto.split(/\r?\n/).filter(l => l.trim());
    if (!linhas.length) { toast('Arquivo CSV vazio.'); $('#imp-vaos').value = ''; return; }
    const sep = linhas[0].includes(';') ? ';' : ',';
    const cab = parseCsvLinha(linhas[0], sep).map(h => semAcento(h));
    const idx = n => cab.indexOf(n);
    const req = ['enchimento', 'sobrecarga', 'vao_max', 'trelica'];
    if (req.some(r => idx(r) < 0)) { toast('Cabeçalho inválido. Esperado: ' + req.join(';') + ';aco_kg_m;armadura'); $('#imp-vaos').value = ''; return; }
    const novos = [], erros = [];
    linhas.slice(1).forEach((l, k) => {
      const c = parseCsvLinha(l, sep);
      const en = semAcento(c[idx('enchimento')]);
      const tr = semAcento(c[idx('trelica')]);
      const e = db.enchimentos.find(x => semAcento(x.id) === en || semAcento(x.nome) === en);
      const t = db.trelicas.find(x => semAcento(x.id) === tr || semAcento(x.codigo) === tr);
      if (!e || !t) { erros.push(`linha ${k + 2}`); return; }
      novos.push({ id: Store.uid('v'), enchimentoId: e.id, trelicaId: t.id, sobrecarga: num(c[idx('sobrecarga')]),
        vaoMax: num(c[idx('vao_max')]), acoKgM: idx('aco_kg_m') >= 0 ? num(c[idx('aco_kg_m')]) : 0,
        armadura: idx('armadura') >= 0 ? c[idx('armadura')] : '' });
    });
    $('#imp-vaos').value = '';
    if (!novos.length) { toast('Nenhuma linha válida. ' + (erros.length ? 'Erros: ' + erros.join(', ') : '')); return; }
    if (!(await confirmar(`Substituir a tabela de vãos por <b>${novos.length}</b> linha(s)?${erros.length ? `<br>Ignoradas (enchimento/treliça não encontrados): ${erros.join(', ')}` : ''}`, 'Substituir'))) return;
    db.vaos = novos;
    persistir(true);
    toast('Tabela de vãos importada.');
    viewConfigManterScroll();
  }

  /* ============================== Início ============================== */
  render();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
