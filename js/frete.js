/* =========================================================================
 * Módulo de Frete e Roteirização (CEP + Geocodificação + Rota Viária).
 * Origem padrão: Lajes Independência
 * Rua Pedro Chempeck, 309 - Barigui, Araucária - PR, CEP 83707-460
 * Usa APIs públicas gratuitas compatíveis com CORS (mesmo em file://):
 * - CEP: BrasilAPI v2 (já traz coordenadas GPS!) com fallback para ViaCEP
 * - Geocodificação: Photon (Komoot/OSM, CORS aberto) com fallback Nominatim
 * - Rota viária: OSRM com fallback geométrico (Haversine × 1,32)
 * Todas as requisições possuem timeout de 7s para não travar em 4G fraco.
 * ========================================================================= */
(function (root) {
  'use strict';

  const ORIGEM_PADRAO = {
    endereco: 'Rua Pedro Chempeck, 309, Barigui, Araucária - PR, 83707-460, Brasil',
    lat: -25.5280,
    lon: -49.3525
  };

  // Atalhos rápidos (offline) saindo do bairro Barigui, Araucária - PR (km rodoviário aproximado de ida)
  const ATALHOS_RMC = [
    { rotulo: 'Araucária – Barigui / Thomaz Coelho / Tindiquera', cidade: 'Araucária - PR', km: 4 },
    { rotulo: 'Araucária – Centro / Fazenda Velha / Costeira', cidade: 'Araucária - PR', km: 9 },
    { rotulo: 'Araucária – Capela Velha / Passaúna', cidade: 'Araucária - PR', km: 11 },
    { rotulo: 'Araucária – Área Rural / Guajuvira', cidade: 'Araucária - PR', km: 22 },
    { rotulo: 'Curitiba – CIC (Sul / Augusta / São Miguel)', cidade: 'Curitiba - PR', km: 7 },
    { rotulo: 'Curitiba – Tatuquara / Campo de Santana / Caximba', cidade: 'Curitiba - PR', km: 12 },
    { rotulo: 'Curitiba – Pinheirinho / Sítio Cercado / Umbará', cidade: 'Curitiba - PR', km: 15 },
    { rotulo: 'Curitiba – Fazendinha / Portão / Novo Mundo / Capão Raso', cidade: 'Curitiba - PR', km: 15 },
    { rotulo: 'Curitiba – Campo Comprido / Orleans / Santa Felicidade', cidade: 'Curitiba - PR', km: 17 },
    { rotulo: 'Curitiba – Centro / Água Verde / Batel', cidade: 'Curitiba - PR', km: 21 },
    { rotulo: 'Curitiba – Boqueirão / Hauer / Uberaba / Cajuru', cidade: 'Curitiba - PR', km: 24 },
    { rotulo: 'Curitiba – Boa Vista / Bacacheri / Santa Cândida', cidade: 'Curitiba - PR', km: 28 },
    { rotulo: 'Fazenda Rio Grande', cidade: 'Fazenda Rio Grande - PR', km: 23 },
    { rotulo: 'Campo Largo', cidade: 'Campo Largo - PR', km: 25 },
    { rotulo: 'Contenda', cidade: 'Contenda - PR', km: 28 },
    { rotulo: 'São José dos Pinhais', cidade: 'São José dos Pinhais - PR', km: 29 },
    { rotulo: 'Pinhais', cidade: 'Pinhais - PR', km: 30 },
    { rotulo: 'Colombo / Almirante Tamandaré', cidade: 'Colombo - PR', km: 33 },
    { rotulo: 'Mandirituba', cidade: 'Mandirituba - PR', km: 35 },
    { rotulo: 'Balsa Nova', cidade: 'Balsa Nova - PR', km: 38 },
    { rotulo: 'Quatro Barras / Campina Grande do Sul', cidade: 'Quatro Barras - PR', km: 44 },
    { rotulo: 'Lapa', cidade: 'Lapa - PR', km: 52 }
  ];

  async function fetchJsonComTimeout(url, opcoes, timeoutMs) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 7000) : null;
    try {
      const resp = await fetch(url, Object.assign({}, opcoes || {}, ctrl ? { signal: ctrl.signal } : {}));
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return await resp.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function limparCep(cep) {
    return String(cep || '').replace(/\D/g, '').slice(0, 8);
  }

  function formatarCep(cep) {
    const d = limparCep(cep);
    return d.length === 8 ? d.slice(0, 5) + '-' + d.slice(5) : d;
  }

  async function buscarCep(cep) {
    const limpo = limparCep(cep);
    if (limpo.length !== 8) throw new Error('Informe um CEP com 8 dígitos.');

    // 1) Tenta BrasilAPI v2 primeiro (retorna endereço + coordenadas GPS quando disponíveis)
    try {
      const b = await fetchJsonComTimeout(`https://brasilapi.com.br/api/cep/v2/${limpo}`, null, 6000);
      if (b && (b.city || b.street)) {
        const coords = b.location && b.location.coordinates ? b.location.coordinates : {};
        const lat = parseFloat(coords.latitude);
        const lon = parseFloat(coords.longitude);
        return {
          cep: formatarCep(limpo),
          logradouro: b.street || '',
          bairro: b.neighborhood || '',
          cidade: b.city ? `${b.city} - ${b.state}` : '',
          localidade: b.city || '',
          uf: b.state || '',
          lat: Number.isFinite(lat) ? lat : null,
          lon: Number.isFinite(lon) ? lon : null
        };
      }
    } catch (e) {
      // fallback para ViaCEP abaixo
    }

    // 2) Fallback: ViaCEP
    let d;
    try {
      d = await fetchJsonComTimeout(`https://viacep.com.br/ws/${limpo}/json/`, null, 6000);
    } catch (e) {
      throw new Error('Sem conexão ou falha ao consultar o CEP.');
    }
    if (!d || d.erro) throw new Error('CEP não encontrado.');
    return {
      cep: formatarCep(limpo),
      logradouro: d.logradouro || '',
      bairro: d.bairro || '',
      cidade: d.localidade ? `${d.localidade} - ${d.uf}` : '',
      localidade: d.localidade || '',
      uf: d.uf || '',
      lat: null,
      lon: null
    };
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = g => (g * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  async function geocodificarPhoton(q) {
    // Photon (OSM) funciona sem restrição de Referer em file:// e prioriza proximidade do Paraná (-25.5, -49.3)
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=-25.528&lon=-49.352&limit=3`;
    const d = await fetchJsonComTimeout(url, null, 6000);
    if (!d || !Array.isArray(d.features) || !d.features.length) return null;
    const br = d.features.find(f => f.properties && (f.properties.countrycode === 'BR' || /brasil|brazil/i.test(f.properties.country || ''))) || d.features[0];
    if (!br || !br.geometry || !Array.isArray(br.geometry.coordinates)) return null;
    const [lon, lat] = br.geometry.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const p = br.properties || {};
    return {
      lat,
      lon,
      displayName: [p.name || p.street, p.district, p.city, p.state].filter(Boolean).join(', ') || q
    };
  }

  async function geocodificarNominatim(q) {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(q)}`;
    const arr = await fetchJsonComTimeout(url, { headers: { 'Accept-Language': 'pt-BR' } }, 6000);
    if (!Array.isArray(arr) || !arr.length) return null;
    const lat = parseFloat(arr[0].lat);
    const lon = parseFloat(arr[0].lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon, displayName: arr[0].display_name || q };
  }

  async function geocodificarQuery(q) {
    try {
      const p = await geocodificarPhoton(q);
      if (p) return p;
    } catch (e) {}
    try {
      const n = await geocodificarNominatim(q);
      if (n) return n;
    } catch (e) {}
    return null;
  }

  async function geocodificarDestino(cliente) {
    const end = String(cliente.endereco || '').trim();
    const cid = String(cliente.cidade || '').trim() || 'Araucária - PR';
    const cep = limparCep(cliente.cep);

    // Se o CEP for preenchido, tenta primeiro pegar coordenadas diretas via BrasilAPI CEP v2 quando não há rua
    if (cep.length === 8 && !end) {
      try {
        const dCep = await buscarCep(cep);
        if (Number.isFinite(dCep.lat) && Number.isFinite(dCep.lon)) {
          return { lat: dCep.lat, lon: dCep.lon, displayName: [dCep.logradouro, dCep.bairro, dCep.cidade].filter(Boolean).join(', ') };
        }
      } catch (e) {}
    }

    const tentativas = [];
    if (end && cid) tentativas.push(`${end}, ${cid}, Brasil`);
    const ruaSemNum = end.split(',')[0].replace(/\b\d+\b/g, '').trim();
    if (ruaSemNum && ruaSemNum !== end && cid) tentativas.push(`${ruaSemNum}, ${cid}, Brasil`);
    if (cliente.bairro && cid) tentativas.push(`${cliente.bairro}, ${cid}, Brasil`);
    if (cep.length === 8) {
      try {
        const dCep = await buscarCep(cep);
        if (Number.isFinite(dCep.lat) && Number.isFinite(dCep.lon)) {
          return { lat: dCep.lat, lon: dCep.lon, displayName: [dCep.logradouro, dCep.bairro, dCep.cidade].filter(Boolean).join(', ') };
        }
      } catch (e) {}
      tentativas.push(`${formatarCep(cep)}, Brasil`);
    }
    if (cid) tentativas.push(`${cid}, Brasil`);

    for (const q of tentativas) {
      const g = await geocodificarQuery(q);
      if (g && Number.isFinite(g.lat) && Number.isFinite(g.lon)) {
        return Object.assign({ consultaUsada: q }, g);
      }
    }
    throw new Error('Não foi possível localizar esse endereço no mapa. Verifique rua/cidade ou escolha uma região de atalho.');
  }

  async function rotaViaria(origLat, origLon, destLat, destLon) {
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${origLon},${origLat};${destLon},${destLat}?overview=false`;
      const d = await fetchJsonComTimeout(url, null, 7000);
      if (d && d.routes && d.routes[0]) {
        return {
          km: Math.max(0.5, Math.round((d.routes[0].distance / 1000) * 10) / 10),
          minutos: Math.max(1, Math.round(d.routes[0].duration / 60)),
          metodo: 'rota rodoviária (OSRM)'
        };
      }
    } catch (e) {
      // fallback geométrico abaixo
    }
    const reta = haversineKm(origLat, origLon, destLat, destLon);
    const estimado = Math.max(0.5, Math.round(reta * 1.32 * 10) / 10);
    return {
      km: estimado,
      minutos: Math.max(3, Math.round((estimado / 38) * 60)),
      metodo: 'estimativa viária (linha reta × 1,32)'
    };
  }

  async function calcularDistanciaObra(params, cliente, coordsConhecidas) {
    const origLat = Number.isFinite(parseFloat(params.fabricaLat)) ? parseFloat(params.fabricaLat) : ORIGEM_PADRAO.lat;
    const origLon = Number.isFinite(parseFloat(params.fabricaLon)) ? parseFloat(params.fabricaLon) : ORIGEM_PADRAO.lon;
    const dest = coordsConhecidas && Number.isFinite(coordsConhecidas.lat) && Number.isFinite(coordsConhecidas.lon)
      ? coordsConhecidas
      : await geocodificarDestino(cliente);
    const rota = await rotaViaria(origLat, origLon, dest.lat, dest.lon);
    return {
      km: rota.km,
      minutos: rota.minutos,
      metodo: rota.metodo,
      destinoEncontrado: dest.displayName || '',
      lat: dest.lat,
      lon: dest.lon
    };
  }

  function linkGoogleMaps(params, cliente) {
    const origem = [params.fabricaEndereco, params.fabricaCidade, params.fabricaCep]
      .filter(Boolean).join(', ') || ORIGEM_PADRAO.endereco;
    const destino = [cliente.endereco, cliente.bairro, cliente.cidade, cliente.cep]
      .filter(Boolean).join(', ');
    if (!destino) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(origem)}`;
    }
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origem)}&destination=${encodeURIComponent(destino)}&travelmode=driving`;
  }

  const Frete = {
    ORIGEM_PADRAO,
    ATALHOS_RMC,
    limparCep,
    formatarCep,
    buscarCep,
    geocodificarQuery,
    calcularDistanciaObra,
    linkGoogleMaps
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Frete;
  else root.Frete = Frete;
})(typeof window !== 'undefined' ? window : globalThis);
