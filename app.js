/* Novanta 3.0 | Frontend PWA standalone, dati reali solo tramite Supabase / PitchAPI. */
(() => {
  'use strict';
  const CONF = window.NOVANTA_CONFIG || {};
  const API = String(CONF.endpoint || '').trim().replace(/\/$/, '');
  const PROB_API = String(CONF.probabilityEndpoint || (API.endsWith('/novanta') ? API.replace(/\/novanta$/, '/novanta-prob') : '')).trim().replace(/\/$/, '');
  const ONESIGNAL_ID = String(CONF.oneSignalAppId || '').trim();
  const SECTIONS = [
    ['events', 'Eventi'], ['probabilities', 'Probabilità'], ['stats', 'Statistiche'], ['lineups', 'Formazioni'],
    ['shots', 'Tiri'], ['advanced', 'Analisi'], ['heatmaps', 'Heatmap'], ['players', 'Giocatori'],
  ];
  const LEAGUES = {
    'serie-a': 'Serie A', champions: 'Champions League', 'coppa-italia': 'Coppa Italia',
  };
  const PUSH_OPTIONS = [
    ['kickoff', 'Inizio partita'], ['goal', 'Gol e correzioni al risultato'],
    ['red', 'Espulsioni'], ['halftime', 'Intervallo'], ['final', 'Fine partita'],
  ];
  const $ = (sel) => document.querySelector(sel);
  const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const read = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch { return fallback; } };
  const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} };
  const rparts = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const romeDay = (d = new Date()) => { const parts = rparts(d); const g = (t) => parts.find((v) => v.type === t)?.value || '00'; return `${g('year')}-${g('month')}-${g('day')}`; };
  const offsetDay = (day, delta) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + delta); return d.toISOString().slice(0, 10); };
  const dateLabel = (day) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
  const clockTime = (iso) => { if (!iso) return '—'; const d = new Date(iso); return Number.isNaN(+d) ? '—' : new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(d); };
  const fmt = (v, dp = 2) => v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? '—' : Number(v).toLocaleString('it-IT', { maximumFractionDigits: dp });
  const shorten = (v) => String(v || '?').replace(/\b(?:FC|AC|AS|SSC|CF|Calcio|Football|Club)\b/gi, '').trim().slice(0, 2).toUpperCase();
  const isLive = (m) => ['started', 'live', 'in_progress', 'half_time', 'halftime', '1h', '2h', 'et', 'pen'].includes(String(m.status || '').toLowerCase());
  const isDone = (m) => ['finished', 'ft', 'aet', 'pens', 'after_extra_time', 'after_penalties'].includes(String(m.status || '').toLowerCase());
  const isScheduled = (m) => ['not_started', 'scheduled', 'ns', 'tbd', 'upcoming'].includes(String(m.status || '').toLowerCase());
  const isMatchId = (v) => /^m_[A-Za-z0-9]{6}$/.test(String(v));
  const uuid = read('novanta:pitch:device', null) || (crypto.randomUUID ? crypto.randomUUID() : '00000000-0000-4000-8000-000000000000');
  save('novanta:pitch:device', uuid);
  const savedF = read('novanta:pitch:favorites', []);
  const state = {
    date: romeDay(), pivot: 0, filter: 'all', tab: 'all', fixtures: [],
    favorites: new Set(Array.isArray(savedF) ? savedF.filter(isMatchId) : []),
    known: read('novanta:pitch:known', {}), coverage: null, lastFetched: null,
    error: '', stale: false, busy: false, section: 'events', activeMatch: null,
    sectionData: {}, heatIndex: 0, replayIndex: null, notifyEnabled: !!read('novanta:pitch:push', false),
    prefs: { kickoff: true, goal: true, red: true, halftime: false, final: true, ...read('novanta:pitch:prefs', {}) },
  };
  let seq = 0, sectionSeq = 0, toastTimer, onesignalPromise;

  function showToast(message) {
    const el = $('#toast'); el.textContent = message; el.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
  }
  function banner(message, options = {}) {
    const node = $('#global-banner'); node.textContent = message; node.classList.toggle('hidden', !message);
    if (options.warning) node.classList.add('warning'); else node.classList.remove('warning');
  }
  function renderCalendar() {
    const today = romeDay();
    $('#days').innerHTML = [-2,-1,0,1,2].map((n) => {
      const day = offsetDay(today, state.pivot + n), date = new Date(`${day}T12:00:00Z`);
      const weekday = new Intl.DateTimeFormat('it-IT', { weekday: 'short', timeZone: 'UTC' }).format(date).replace('.', '');
      return `<button class="day-button ${day === state.date ? 'active' : ''}" data-day="${day}" aria-label="${h(dateLabel(day))}" aria-pressed="${day === state.date}"><span>${h(weekday)}</span><span>${date.getUTCDate()}</span></button>`;
    }).join('');
  }
  function status(m) {
    const s = String(m.status || '').toLowerCase();
    if (['half_time', 'halftime', 'ht'].includes(s) || m.minute === 'HT') return 'Intervallo';
    if (isLive(m)) return m.minute || 'LIVE';
    if (isDone(m)) return 'Finale';
    if (['postponed', 'cancelled', 'suspended'].includes(s)) return ({ postponed: 'Rinviata', cancelled: 'Annullata', suspended: 'Sospesa' })[s];
    return 'Da iniziare';
  }
  function card(m) {
    const key = m.league_key || 'other', followed = state.favorites.has(String(m.id));
    const score = m.home_score !== null && m.home_score !== undefined && m.away_score !== null && m.away_score !== undefined;
    return `<article class="match-card ${isLive(m) ? 'live' : ''}">
      <button class="star ${followed ? 'selected' : ''}" data-star="${h(m.id)}" aria-label="${followed ? 'Non seguire' : 'Segui'} ${h(m.home_team)} - ${h(m.away_team)}" aria-pressed="${followed}">${followed ? '★' : '☆'}</button>
      <button class="match-main" data-match="${h(m.id)}" aria-label="Dettagli ${h(m.home_team)} e ${h(m.away_team)}">
      <span class="match-league"><span class="league-icon ${h(key)}"></span>${h(LEAGUES[key] || m.league_name || 'Competizione')}</span>
      <span class="team-row"><span class="team-abbr">${h(shorten(m.home_team))}</span><span class="team-name">${h(m.home_team)}</span></span>
      <span class="team-row"><span class="team-abbr">${h(shorten(m.away_team))}</span><span class="team-name">${h(m.away_team)}</span></span></button>
      <div class="match-score">${score ? `<div class="score-lines">${h(m.home_score)}<br>${h(m.away_score)}</div>` : `<div class="score-time">${h(clockTime(m.kickoff_utc))}</div>`}
      <span class="match-status ${isLive(m) ? 'live' : ''}">${h(status(m))}</span></div></article>`;
  }
  function currentGames() {
    if (state.tab === 'favorites') {
      const list = [...state.favorites].map((id) => state.fixtures.find((m) => m.id === id) || state.known[id]).filter(Boolean);
      return list.filter((m) => state.filter === 'all' || m.league_key === state.filter);
    }
    return state.fixtures.filter((m) => state.filter === 'all' || m.league_key === state.filter);
  }
  function emptyState() {
    if (!API) return '<div class="empty-state"><div class="empty-icon">90.</div><h3>Collega PitchAPI</h3><p>Il progetto è pronto, ma non è stata inserita la funzione Supabase in config.js. Trovi la procedura in LEGGIMI.md. Nessun risultato viene inventato.</p></div>';
    if (state.busy) return '<div class="empty-state"><div class="empty-icon">◌</div><h3>Caricamento</h3><p>Sto recuperando partite e risultati da PitchAPI.</p></div>';
    if (state.error && !state.fixtures.length) return `<div class="empty-state"><div class="empty-icon">!</div><h3>Dati non disponibili</h3><p>${h(state.error)}</p><button id="retry-button">Riprova</button></div>`;
    if (state.tab === 'favorites') return '<div class="empty-state"><div class="empty-icon">☆</div><h3>Nessuna partita seguita</h3><p>Tocca la stella su una partita. I tuoi preferiti saranno disponibili anche quando cambi giorno.</p><button id="all-button">Mostra partite</button></div>';
    const missing = state.filter !== 'all' && state.coverage && !state.coverage[state.filter];
    if (missing) return `<div class="empty-state"><div class="empty-icon">!</div><h3>Competizione non disponibile</h3><p>${h(LEAGUES[state.filter])} non è presente nel catalogo restituito da PitchAPI. Non mostriamo dati fittizi.</p></div>`;
    return '<div class="empty-state"><div class="empty-icon">–</div><h3>Nessuna partita</h3><p>Nessuna partita disponibile per il giorno e il filtro selezionati.</p><button id="today-button">Oggi</button></div>';
  }
  function renderList() {
    const games = currentGames();
    const groups = [
      ['In diretta', games.filter(isLive)],
      ['In programma', games.filter(isScheduled)],
      ['Risultati', games.filter(isDone)],
      ['Altre', games.filter((m) => !isLive(m) && !isScheduled(m) && !isDone(m))],
    ];
    $('#list').innerHTML = groups.filter((x) => x[1].length).map(([name, items]) => `<section class="match-group"><div class="group-label">${h(name)}${name === 'In diretta' ? '<span class="badge">LIVE</span>' : ''}</div>${items.sort((a,b)=>String(a.kickoff_utc).localeCompare(String(b.kickoff_utc))).map(card).join('')}</section>`).join('') || emptyState();
    $('#live-indicator').classList.toggle('hidden', !state.fixtures.some(isLive));
    $('#view-heading').textContent = state.tab === 'favorites' ? 'Partite seguite' : `Risultati · ${dateLabel(state.date).replace(/ \d{4}$/, '')}`;
    $('#last-updated').textContent = !API ? 'VERSIONE NON CONFIGURATA · NESSUN RISULTATO SIMULATO' : state.lastFetched ? `Dati ${state.stale ? 'memorizzati' : 'aggiornati'} alle ${clockTime(state.lastFetched)} · Fonte PitchAPI` : '';
    document.querySelectorAll('[data-filter]').forEach((el) => el.classList.toggle('selected', el.dataset.filter === state.filter));
    $('#tab-all').classList.toggle('active', state.tab === 'all');
    $('#tab-favorites').classList.toggle('active', state.tab === 'favorites');
    $('#tab-all').setAttribute('aria-current', state.tab === 'all' ? 'page' : 'false');
    $('#tab-favorites').setAttribute('aria-current', state.tab === 'favorites' ? 'page' : 'false');
    $('#connection-dot').className = `connection-dot ${!API || state.error ? 'error' : 'connected'}`;
    if (!API) banner('Configurazione richiesta: apri LEGGIMI.md, crea una chiave PitchAPI gratuita e collega Supabase.');
    else if (state.error) banner(state.error, { warning: true });
    else if (state.coverage && !state.coverage['coppa-italia']) banner('Coppa Italia non risulta nel catalogo PitchAPI attuale. Le altre competizioni rimangono disponibili.');
    else banner('');
  }
  function render() { renderCalendar(); renderList(); }
  async function backend(payload, method = 'GET') {
    if (!API) throw new Error('Inserisci l’indirizzo della Edge Function in config.js.');
    const url = new URL(API);
    if (method === 'GET') Object.entries(payload).forEach(([k,v]) => url.searchParams.set(k, String(v)));
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const r = await fetch(url, { method, headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {},
        body: method === 'POST' ? JSON.stringify(payload) : undefined, signal: controller.signal, cache: 'no-store' });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.ok === false) throw new Error(data.error || `Errore HTTP ${r.status}`);
      return data;
    } finally { clearTimeout(timer); }
  }
  async function load({ silent = false } = {}) {
    if (!API) { state.fixtures = []; state.error = ''; render(); return; }
    const current = ++seq;
    state.busy = !silent; state.error = '';
    if (!silent) renderList();
    try {
      const data = await backend({ action: 'fixtures', date: state.date });
      if (current !== seq) return;
      state.fixtures = Array.isArray(data.fixtures) ? data.fixtures : [];
      state.coverage = data.coverage || {};
      state.stale = !!data.stale;
      state.lastFetched = data.fetched_at || new Date().toISOString();
      for (const m of state.fixtures) if (isMatchId(m.id)) state.known[m.id] = m;
      const recent = Object.values(state.known).sort((a,b) => String(b.kickoff_utc || '').localeCompare(String(a.kickoff_utc || ''))).filter((m,i) => i < 250 || state.favorites.has(String(m.id)));
      state.known = Object.fromEntries(recent.map((m) => [m.id, m]));
      save('novanta:pitch:known', state.known);
      if (data.stale) state.error = 'Fonte momentaneamente non raggiungibile. Mostro l’ultimo dato salvato.';
      save(`novanta:pitch:day:${state.date}`, { fixtures: state.fixtures, at: state.lastFetched });
    } catch (e) {
      if (current !== seq) return;
      state.error = e.name === 'AbortError' ? 'Connessione scaduta. Riprova.' : e.message;
      const local = read(`novanta:pitch:day:${state.date}`, null);
      state.fixtures = Array.isArray(local?.fixtures) ? local.fixtures : [];
      state.lastFetched = local?.at || null;
      state.stale = !!local;
    } finally { if (current === seq) { state.busy = false; render(); } }
  }
  function syncPrefs() {
    save('novanta:pitch:favorites', [...state.favorites]); save('novanta:pitch:prefs', state.prefs);
    if (!API) return;
    backend({ action: 'preferences', device_id: uuid, favorites: [...state.favorites].slice(0,60),
      options: state.prefs, push_enabled: state.notifyEnabled }, 'POST')
      .catch((e) => { console.warn('Novanta sync', e); showToast('Preferiti locali salvati; sincronizzazione non riuscita.'); });
  }
  function toggleFavorite(id) {
    if (!isMatchId(id)) return;
    if (state.favorites.has(id)) state.favorites.delete(id);
    else if (state.favorites.size >= 60) return showToast('Puoi seguire fino a 60 partite.');
    else state.favorites.add(id);
    renderList(); syncPrefs();
    showToast(state.favorites.has(id) ? 'Partita seguita' : 'Partita rimossa');
  }
  function closeSheets() {
    $('#detail-sheet').classList.add('hidden'); $('#settings-sheet').classList.add('hidden'); $('#sheet-backdrop').classList.add('hidden');
    state.activeMatch = null;
  }
  async function openMatch(id) {
    const m = state.fixtures.find((x) => x.id === id) || state.known[id];
    if (!m) return showToast('Apri prima il giorno della partita.');
    state.activeMatch = id; state.section = 'events'; state.sectionData = {}; state.heatIndex = 0; state.replayIndex = null;
    $('#sheet-backdrop').classList.remove('hidden'); $('#detail-sheet').classList.remove('hidden');
    const displayScore = m.home_score != null && m.away_score != null ? `${m.home_score} – ${m.away_score}` : clockTime(m.kickoff_utc);
    $('#detail-content').innerHTML = `<div class="sheet-kicker">${h(LEAGUES[m.league_key] || m.league_name || '')}</div>
      <div class="detail-head"><div class="detail-team"><div class="large-abbr">${h(shorten(m.home_team))}</div>${h(m.home_team)}</div>
      <div class="detail-result">${h(displayScore)}</div><div class="detail-team"><div class="large-abbr">${h(shorten(m.away_team))}</div>${h(m.away_team)}</div></div>
      <div class="detail-meta">${h(status(m))} · ${h(dateLabel(m.date || state.date))}${m.stage ? ' · ' + h(m.stage) : ''}</div>
      <nav class="detail-tabs" aria-label="Sezioni del dettaglio partita">${SECTIONS.map(([key, label]) => `<button data-section="${key}" class="detail-tab ${key === 'events' ? 'active' : ''}">${h(label)}</button>`).join('')}</nav>
      <div id="section-content" class="section-content" aria-live="polite"></div>`;
    await loadSection('events');
  }
  function noData(msg) { return `<div class="detail-empty">${h(msg)}</div>`; }
  async function loadSection(section) {
    if (!state.activeMatch || !SECTIONS.some((s) => s[0] === section)) return;
    state.section = section;
    document.querySelectorAll('[data-section]').forEach((el) => el.classList.toggle('active', el.dataset.section === section));
    const content = $('#section-content'); if (!content) return;
    if (section === 'probabilities') return loadProbabilities();
    if (Object.prototype.hasOwnProperty.call(state.sectionData, section)) return renderSection(section, state.sectionData[section]);
    content.innerHTML = '<p class="help-text">Caricamento dati della partita…</p>';
    const currentId = state.activeMatch, currentSeq = ++sectionSeq;
    try {
      const result = await backend({ action: 'details', id: currentId, section });
      if (state.activeMatch !== currentId || state.section !== section || currentSeq !== sectionSeq) return;
      state.sectionData[section] = result.data || null;
      renderSection(section, result.data);
    } catch (e) {
      if (state.activeMatch === currentId && state.section === section && currentSeq === sectionSeq) content.innerHTML = noData(`Dati non disponibili: ${e.message}`);
    }
  }
  // Novanta 3.0: probabilità centralizzate su una seconda funzione, senza toccare notifiche e preferiti.
  async function loadProbabilities({quiet=false}={}) {
    const id=state.activeMatch, ticket=++sectionSeq, node=$('#section-content');
    if(!node||!id||state.section!=='probabilities')return;
    if(!PROB_API){node.innerHTML=noData('Funzione novanta-prob non configurata. Consulta la guida 3.0.');return;}
    if(!quiet||!state.sectionData.probabilities)node.innerHTML='<p class="help-text">Calcolo delle probabilità…</p>';
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),35000);
    try{
      const url=new URL(PROB_API);url.searchParams.set('action','probabilities');url.searchParams.set('id',id);
      const res=await fetch(url,{cache:'no-store',signal:controller.signal});
      const result=await res.json().catch(()=>({}));if(!res.ok||result.ok!==true)throw new Error(result.error||`HTTP ${res.status}`);
      if(id!==state.activeMatch||state.section!=='probabilities'||ticket!==sectionSeq)return;
      state.sectionData.probabilities=result;renderProbabilities(result);
      // Aggiorna il risultato nell'intestazione solo da un punteggio corrente verificato.
      if(result.mode==='live'&&result.prediction?.score&&!result.stale){const s=result.prediction.score;$('#detail-content .detail-result').textContent=`${s[0]} – ${s[1]}`;}
    }catch(e){if(id!==state.activeMatch||state.section!=='probabilities'||ticket!==sectionSeq)return;
      if(state.sectionData.probabilities){renderProbabilities({...state.sectionData.probabilities,stale:true,notice:'Aggiornamento non riuscito: '+e.message});}
      else node.innerHTML=noData('Probabilità non disponibili: '+e.message)+'<button class="prob-refresh" id="prob-refresh">Riprova</button>';}finally{clearTimeout(timeout);}
  }
  const probPct=p=>typeof p==='number'&&Number.isFinite(p)?p>0&&p<.005?'&lt;1%':p<1&&p>.995?'&gt;99%':Math.round(Math.max(0,Math.min(1,p))*100)+'%':'—';
  const roundedLabel=(v,p)=>v==='0%'&&p>0?'&lt;1%':v==='100%'&&p<1?'&gt;99%':v;
  function rounded100(values){if(!Array.isArray(values)||values.length!==3||values.some(v=>!Number.isFinite(v)||v<0))return ['—','—','—'];const sum=values.reduce((a,b)=>a+b,0);if(!sum)return ['—','—','—'];const exact=values.map(v=>100*v/sum),floor=exact.map(Math.floor);let left=100-floor.reduce((a,b)=>a+b,0);const order=[0,1,2].sort((a,b)=>(exact[b]-floor[b])-(exact[a]-floor[a]));for(let i=0;i<left;i++)floor[order[i%3]]++;return floor.map(v=>v+'%');}
  const pc=['#d0f476','#a4a8b1','#8caaf8'];
  function probabilityTriplet(p,labels){const r=rounded100(p);return `<div class="prob-triplet">${labels.map((v,i)=>`<div><strong style="color:${pc[i]}">${roundedLabel(r[i],p[i])}</strong><span>${h(v)}</span></div>`).join('')}</div><div class="prob-stack" aria-hidden="true">${p.map((v,i)=>`<span style="background:${pc[i]};flex:${Number.isFinite(v)?Math.max(0,v):0}"></span>`).join('')}</div>`;}
  function probRows(labels,values){return labels.map((label,i)=>`<div class="prob-row"><span>${h(label)}</span><strong>${probPct(values?.[i])}</strong></div>`).join('');}
  function probGraph(history,names,replay=false){const points=(Array.isArray(history)?history:[]).filter(v=>Number.isFinite(v.minute)&&Array.isArray(v.outcome)&&v.outcome.length===3&&v.outcome.every(Number.isFinite));if(points.length<2)return '<p class="data-note">Lo storico si popola con le osservazioni effettive del monitor. Non vengono inventati punti mancanti.</p>';
    // L'asse x usa i minuti di gioco, non la distanza fra i punti.
    const byMin=new Map();for(const p of points)byMin.set(p.minute,p);const sorted=[...byMin.values()].sort((a,b)=>a.minute-b.minute);const X=m=>28+clampProb(m/90)*294,Y=p=>12+(1-clampProb(p))*112;
    const grid=[0,.25,.5,.75,1].map(v=>`<line x1="28" x2="322" y1="${Y(v)}" y2="${Y(v)}" stroke="#41434a" stroke-dasharray="3 4"/><text x="23" y="${Y(v)+3}" fill="#90939e" font-size="8" text-anchor="end">${Math.round(v*100)}</text>`).join('');
    const series=[0,1,2].map(i=>`<polyline fill="none" stroke="${pc[i]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${sorted.map(p=>`${X(p.minute).toFixed(2)},${Y(p.outcome[i]).toFixed(2)}`).join(' ')}"/>${sorted.map(p=>`<circle cx="${X(p.minute).toFixed(2)}" cy="${Y(p.outcome[i]).toFixed(2)}" r="1.7" fill="${pc[i]}"/>`).join('')}`).join('');
    return `<svg class="prob-chart" viewBox="0 0 334 148" role="img" aria-label="Grafico ${replay?'retrospettivo':'delle previsioni registrate'} per minuto">${grid}${series}${[0,15,30,45,60,75,90].map(t=>`<text x="${X(t)}" y="143" font-size="8" text-anchor="middle" fill="#a4a8b1">${t}'</text>`).join('')}</svg><div class="prob-legend">${names.map((n,i)=>`<span><i style="background:${pc[i]}"></i>${h(n)}</span>`).join('')}</div><p class="data-note">${replay?'Ricostruzione a posteriori, non previsione archiviata.':'Solo punti realmente salvati; le linee collegano le osservazioni disponibili.'}</p>`;
  }
  function clampProb(p){return Math.max(0,Math.min(1,p));}
  function renderProbabilities(d){const node=$('#section-content');if(!node)return;const f=d.fixture||state.known[state.activeMatch]||{},names=[f.home_team||'Casa','Pareggio',f.away_team||'Ospite'];const replay=d.mode==='replay',finished=d.mode==='finished';
    let p=d.prediction;let replayControls='';const history=Array.isArray(d.history)?d.history:[];
    if(replay&&Array.isArray(d.replay)&&d.replay.length){let idx=Number.isInteger(state.replayIndex)?state.replayIndex:d.replay.findIndex(x=>x.minute===60);idx=Math.max(0,Math.min(d.replay.length-1,idx<0?0:idx));state.replayIndex=idx;p=d.replay[idx];replayControls=`<div class="prob-replay"><label for="prob-replay">Minuto della ricostruzione</label><select class="heat-select" id="prob-replay">${d.replay.map((r,i)=>`<option value="${i}" ${i===idx?'selected':''}>${h(r.minute)}′ · ${h(r.score?.join(' – '))}</option>`).join('')}</select></div>`;}
    const header=`<div class="prob-top"><div><div class="prob-kicker">MODELLO NOVANTA</div><h3>Probabilità<span class="green-period">.</span></h3></div><button class="prob-refresh" id="prob-refresh" aria-label="Aggiorna probabilità">Aggiorna</button></div><p class="prob-note ${d.stale?'warn':''}">${h(d.notice||'Stime statistiche, non certezze.')}${d.stale?' · Dato non recente.':''}</p>`;
    if(d.mode==='unavailable'){node.innerHTML=header+noData('Previsioni non disponibili per questo stato della partita.');return;}
    if(finished){const last=history.at(-1);node.innerHTML=header+`<div class="prob-panel"><div class="prob-kicker">ULTIMA PREVISIONE REGISTRATA${last?' · '+h(last.minute)+'′':''}</div>${last?.outcome?probabilityTriplet(last.outcome,names):''}<p class="data-note">Il risultato finale è già noto. Non viene mostrato come una nuova previsione.</p></div><div class="prob-panel"><h4>Andamento durante la partita</h4>${probGraph(history,names)}</div>`;return;}
    if(!p||!Array.isArray(p.outcome)||!Array.isArray(p.next)){node.innerHTML=header+noData('Stima non disponibile.');return;}
    const model=d.model||{},trained=model.kind==='trained',modelText=trained?(p.validated?'Modello storico testato':'Modello storico · dati ridotti / non validato per questo stato'):'Modello iniziale · non calibrato';const chosen=model.testing?.[model.selected];
    const nextR=rounded100(p.next);const nextLabels=[names[0],names[2],'Nessun altro gol'];
    const facts=[['Gol futuri attesi',p.lambda?.map(v=>fmt(v,2)).join(' / ')],['xG accumulati',p.xg?.map(v=>fmt(v,2)).join(' / ')],['xG ultimi 15′',p.recent?.map(v=>fmt(v,2)).join(' / ')],['Espulsioni',p.reds?.join(' / ')],['Rating Elo',p.ratings?.map(v=>v==null?'—':fmt(v,0)).join(' / ')]];
    node.innerHTML=header+replayControls+`<div class="prob-meta"><span>${h(d.mode==='prematch'?'Pre-partita':`${p.minute}′ · ${p.score.join(' – ')}`)}</span><span>${h(modelText)}</span></div>
      <div class="prob-panel"><h4>Esito finale · 90 minuti</h4>${probabilityTriplet(p.outcome,names)}</div>
      <div class="prob-panel"><h4>Prossimo gol</h4>${nextLabels.map((label,i)=>`<div class="prob-bar-row"><span>${h(label)}</span><div class="prob-bar"><i style="width:${100*clampProb(p.next[i])}%;background:${[pc[0],pc[2],pc[1]][i]}"></i></div><strong>${roundedLabel(nextR[i],p.next[i])}</strong></div>`).join('')}</div>
      <div class="prob-panel"><h4>Gol rimanenti</h4>${probRows(['Almeno 1 gol','Almeno 2 gol','Almeno 3 gol','Almeno 4 gol'],p.more)}<div class="prob-rule"></div>${probRows([names[0]+' segna ancora',names[2]+' segna ancora','Entrambe segnano ancora'],[...p.team_more,p.both_more])}${p.comeback!=null?probRows(['Rimonta con vittoria della squadra in svantaggio'],[p.comeback]):''}</div>
      <div class="prob-panel"><h4>Gol entro</h4><div class="prob-tiles three">${[5,10,15].map((t,i)=>`<div><strong>${probPct(p.windows?.[i])}</strong><span>${t} min*</span></div>`).join('')}</div><p class="data-note">* Entro il tempo regolamentare rimanente, se inferiore.</p></div>
      <div class="prob-panel"><h4>Risultati esatti più probabili</h4><div class="prob-tiles four">${(p.exact||[]).map(x=>`<div><strong>${h(x.home)}–${h(x.away)}</strong><span>${probPct(x.p)}</span></div>`).join('')}</div></div>
      <div class="prob-panel"><h4>Andamento delle probabilità</h4>${probGraph(history,names,replay)}</div>
      <details class="prob-panel prob-method"><summary>Dati, modello e qualità</summary><p class="data-note">Casa / Ospite · ${h(p.quality||'')}. ${h(modelText)}. Le stime derivano da un modello Poisson dei gol futuri; non usano quote bookmaker.</p>${facts.map(([label,value])=>`<div class="prob-row"><span>${h(label)}</span><strong>${h(value??'Non disponibile')}</strong></div>`).join('')}
      ${trained&&chosen?`<p class="data-note">Partite con xG: ${h(model.n)} · Addestramento ${h(model.split?.train)} · Validazione ${h(model.split?.validation)} · Test ${h(model.split?.test)}. Sul test cronologico: log loss 1X2 ${fmt(chosen.log_loss,3)}; Brier 1X2 ${fmt(chosen.brier,3)}; log loss prossimo gol ${fmt(chosen.next_log_loss,3)}. Più bassi sono meglio. Non misurano la precisione della singola partita.</p>`:'<p class="data-note">Nessun backtest reale disponibile per questa stima. I coefficienti iniziali sono ipotesi e non vanno interpretati come probabilità calibrate.</p>'}<p class="data-note">${d.source_at?'Fonte live '+h(clockTime(d.source_at))+' · ':''}${d.fetched_at?'Calcolo '+h(clockTime(d.fetched_at))+' · ':''}Valori arrotondati; le stime estreme non sono certezze. Aggiornamento ogni 3 minuti con la scheda aperta. Escluse qualificazioni, supplementari e rigori.</p></details>`;
  }
  function eventText(e) {
    const type = String(e.event_type || e.type || '').toLowerCase();
    const label = ({ goal: 'Gol', redcard: 'Espulsione', yellowcard: 'Ammonizione', substitution: 'Cambio', penalty: 'Rigore' })[type] || type.replaceAll('_', ' ') || 'Evento';
    const own = e.is_own_goal ? ' (autogol)' : e.is_penalty ? ' (rigore)' : '';
    const name = e.player?.name || e.player?.player_name || '';
    const detail = type === 'substitution' ? (e.sub_in_player?.name ? ` → ${e.sub_in_player.name}` : e.player_in?.name ? ` → ${e.player_in.name}` : '') : '';
    return `${label}${own}${name ? ' · ' + name : ''}${detail}`;
  }
  function events(data, m) {
    const rows = Array.isArray(data?.events) ? data.events : [];
    if (!rows.length) return noData('Nessun evento disponibile per questa partita.');
    return `<div class="timeline-heading">Cronologia</div>${rows.slice().sort((a,b)=>(Number(a.minute)||0)-(Number(b.minute)||0)).map((e) => {
      const side = String(e.team_id) === String(m.home_team_id) ? m.home_team : String(e.team_id) === String(m.away_team_id) ? m.away_team : '';
      return `<div class="timeline-row"><span class="timeline-minute">${h(e.minute ?? '—')}${e.minute_added ? '+' + h(e.minute_added) : ''}'</span><span class="timeline-text">${h(eventText(e))}</span><span class="timeline-side">${h(side)}</span></div>`;
    }).join('')}`;
  }
  function stats(data, m) {
    const per = Array.isArray(data?.periods) ? data.periods : [];
    const full = per.find((p) => String(p.period || '').toLowerCase() === 'all') || per[0];
    const groups = Array.isArray(full?.groups) ? full.groups : [];
    if (!groups.length) return noData('Statistiche non disponibili per questo incontro.');
    return `<div class="stat-column-names"><span>${h(m.home_team)}</span><span>${h(m.away_team)}</span></div>${groups.map((group) => `
      <div class="stat-group"><div class="stat-group-title">${h(group.group_name || 'Statistiche')}</div>
      ${(group.items || []).map((row) => {
        const a = String(row.home ?? '—'), b = String(row.away ?? '—'), af = parseFloat(a.replace(',', '.')), bf = parseFloat(b.replace(',', '.'));
        const comparable = Number.isFinite(af) && Number.isFinite(bf) && af + bf > 0 && af >= 0 && bf >= 0;
        const ratio = comparable ? Math.max(2,Math.min(98,af/(af+bf)*100)) : 50;
        return `<div class="stat-row"><div class="stat-values"><strong>${h(a)}</strong><span>${h(row.title || row.key)}</span><strong>${h(b)}</strong></div><div class="stat-track"><div style="width:${ratio}%"></div></div></div>`;
      }).join('')}</div>`).join('')}`;
  }
  function lineupSide(l, name) {
    if (!l) return `<div class="lineup-side">${noData('Formazione non disponibile.')}</div>`;
    const starters = Array.isArray(l.starters) ? l.starters : [];
    return `<div class="lineup-side"><div class="lineup-heading">${h(name)}</div><div class="lineup-formation">${h(l.formation || '—')} · ${l.confirmed ? 'Ufficiale' : 'Probabile'}</div>
      ${l.coach?.name ? `<div class="lineup-coach">Allenatore: ${h(l.coach.name)}</div>` : ''}
      ${starters.length ? starters.map((p) => `<div class="lineup-player"><span class="shirt">${h(p.shirt_number || '·')}</span>${h(p.name || 'Giocatore')}${p.is_captain ? ' (C)' : ''}</div>`).join('') : noData('Giocatori non disponibili')}
      ${Array.isArray(l.subs) && l.subs.length ? `<div class="lineup-coach">Panchina</div>${l.subs.map((p) => `<div class="lineup-player"><span class="shirt">${h(p.shirt_number || '·')}</span>${h(p.name || '')}</div>`).join('')}` : ''}</div>`;
  }
  function lineups(data, m) {
    if (!data?.home && !data?.away) return noData('Formazioni non ancora pubblicate.');
    return `<div class="lineup-layout">${lineupSide(data.home, m.home_team)}${lineupSide(data.away, m.away_team)}</div>`;
  }
  const pitchSvg = `<rect x="10" y="10" width="340" height="210" fill="none" stroke="#647568" stroke-width="1.2"/><line x1="180" y1="10" x2="180" y2="220" stroke="#647568"/><circle cx="180" cy="115" r="30" stroke="#647568" fill="none"/><rect x="10" y="51" width="52" height="128" fill="none" stroke="#647568"/><rect x="298" y="51" width="52" height="128" fill="none" stroke="#647568"/><rect x="10" y="81" width="22" height="68" fill="none" stroke="#647568"/><rect x="328" y="81" width="22" height="68" fill="none" stroke="#647568"/>`;
  function shots(data, m) {
    const all = (Array.isArray(data?.periods) ? data.periods : []).flatMap((p) => p.shots || []);
    if (!all.length) return noData('Nessuna mappa dei tiri disponibile.');
    const home = all.filter((s) => String(s.team_id) === String(m.home_team_id)).length;
    const away = all.filter((s) => String(s.team_id) === String(m.away_team_id)).length;
    const dots = all.map((s, idx) => {
      const x = Number(s.x), y = Number(s.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return '';
      const homeShot = String(s.team_id) === String(m.home_team_id);
      const goal = /goal/i.test(String(s.event_type || ''));
      const cx = 10 + Math.max(0,Math.min(105,x)) / 105 * 340;
      const cy = 10 + Math.max(0,Math.min(68,y)) / 68 * 210;
      const r = Math.max(3, Math.min(12, 3 + (Number(s.expected_goals) || 0)*13));
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${homeShot ? '#d0f476' : '#95a7fa'}" fill-opacity="${goal ? '.95' : '.48'}" stroke="${goal ? '#fff' : '#141b1c'}" stroke-width="${goal ? '2' : '1'}"><title>${h(s.player?.name || 'Tiro')} · ${s.minute ?? '?'}' · xG ${fmt(s.expected_goals)}</title></circle>`;
    }).join('');
    return `<div class="data-note">Coordinate normalizzate verso la porta avversaria. Dimensione dei cerchi proporzionale agli xG.</div>
      <svg class="shot-pitch" viewBox="0 0 360 230" role="img" aria-label="Mappa dei ${all.length} tiri">${pitchSvg}${dots}</svg>
      <div class="shot-summary"><span class="home-key">● ${h(m.home_team)}: ${home} tiri</span><span class="away-key">● ${h(m.away_team)}: ${away} tiri</span></div>
      ${all.slice(0,12).map((s) => `<div class="simple-data-row"><span>${h(s.player?.name || 'Giocatore')} · ${h(s.minute ?? '—')}'</span><strong>xG ${fmt(s.expected_goals)}</strong></div>`).join('')}`;
  }
  function at(obj, path) { return path.split('.').reduce((v,key)=>v == null ? null : v[key], obj); }
  function advanced(data, m) {
    const teams = Array.isArray(data?.teams) ? data.teams : [];
    if (teams.length < 2) return noData('Analisi avanzata non disponibili per questa partita.');
    const metrics = [
      ['xT (minaccia attesa)', 'possession_value.xt_total'],
      ['VAEP offensivo', 'possession_value.vaep_offensive'],
      ['Valore possesso (PV)', 'possession_value.pv_total'],
      ['Passaggi progressivi', 'passing.progressive_passes'],
      ['Passaggi chiave', 'passing.key_passes'],
      ['Passaggi in area', 'passing.passes_into_box'],
      ['Carry', 'carrying.carries'],
      ['Azioni totali', 'actions'],
      ['PPDA', 'defending.ppda'],
      ['Field tilt (%)', 'territory.field_tilt'],
      ['Ingressi in area', 'territory.box_entries'],
    ];
    const rows = metrics.filter(([,path]) => at(teams[0],path) != null || at(teams[1],path) != null);
    if (!rows.length) return noData('Nessuna metrica avanzata valorizzata.');
    return `<div class="data-note">Metriche derivate dagli eventi, disponibili soltanto per gli incontri coperti dal feed avanzato.</div>
      <div class="stat-column-names"><span>${h(m.home_team)}</span><span>${h(m.away_team)}</span></div>
      ${rows.map(([label,path]) => `<div class="metric-line"><strong>${fmt(at(teams[0],path))}</strong><span>${h(label)}</span><strong>${fmt(at(teams[1],path))}</strong></div>`).join('')}`;
  }
  function heatmaps(data, m) {
    const teams = Array.isArray(data?.teams) ? data.teams : [];
    const players = Array.isArray(data?.players) ? data.players : [];
    const choices = [...teams.map((t) => ({ name: t.team?.name || t.side, cells: t.cells || [] })),
      ...players.map((p) => ({ name: p.player?.name || 'Giocatore', cells: p.cells || [] }))];
    if (!choices.length) return noData('Heatmap non disponibile per questo incontro.');
    if (state.heatIndex >= choices.length) state.heatIndex = 0;
    const choice = choices[state.heatIndex];
    const grid = Array.from({length:12},()=>Array(16).fill(0));
    for (const [x,y,count] of choice.cells || []) if (grid[y] && x >= 0 && x < 16) grid[y][x] += Number(count) || 0;
    const max = Math.max(1, ...grid.flat());
    return `<div class="data-note">Le aree più chiare indicano più azioni. Direzione d'attacco verso destra.</div>
      <label class="heat-label" for="heat-choice">Squadra o giocatore</label><select id="heat-choice" class="heat-select">${choices.map((c,i) => `<option value="${i}" ${i === state.heatIndex ? 'selected' : ''}>${h(c.name)}</option>`).join('')}</select>
      <div class="heatmap-field"><div class="heatmap-grid">${grid.flat().map((v) => `<span style="background:rgba(208,244,118,${v ? Math.min(.95,.1+v/max*.85) : .012})"></span>`).join('')}</div><div class="heatmap-midline"></div></div>
      <div class="data-note">${h(choice.name)} · ${choice.cells.reduce((a,c)=>a+(Number(c[2])||0),0)} azioni tracciate.</div>`;
  }
  function playerStat(p, key) {
    for (const group of p.stats || []) for (const item of Object.values(group.stats || {})) if (item && item.key === key) return item.stat?.value ?? null;
    return null;
  }
  function players(data, m) {
    const list = Array.isArray(data) ? data : Array.isArray(data?.players) ? data.players : [];
    if (!list.length) return noData('Statistiche individuali non disponibili.');
    const sections = [[m.home_team_id, m.home_team], [m.away_team_id, m.away_team]];
    return sections.map(([id,name]) => {
      const squad = list.filter((p) => String(p.team_id) === String(id));
      if (!squad.length) return '';
      return `<div class="player-group"><div class="stat-group-title">${h(name)}</div>${squad.map((p) => `<div class="player-line"><span>${h(p.player?.name || 'Giocatore')}</span><span>Gol ${fmt(playerStat(p,'goals'),0)} · Assist ${fmt(playerStat(p,'assists'),0)}</span><strong>${fmt(playerStat(p,'rating_title'),1)}</strong></div>`).join('')}</div>`;
    }).join('');
  }
  function renderSection(section, data) {
    const node = $('#section-content'); if (!node) return;
    const m = state.known[state.activeMatch] || state.fixtures.find((f) => f.id === state.activeMatch);
    if (!m) return;
    if (!data) { node.innerHTML = noData('Questi dati non sono disponibili per la partita selezionata.'); return; }
    node.innerHTML = ({ events, stats, lineups, shots, advanced, heatmaps, players })[section](data,m);
  }
  function openSettings() {
    $('#settings-sheet').classList.remove('hidden'); $('#sheet-backdrop').classList.remove('hidden');
    $('#option-list').innerHTML = PUSH_OPTIONS.map(([key,label]) => `<div class="option"><span>${h(label)}</span><button class="switch ${state.prefs[key] ? 'active' : ''}" data-option="${key}" role="switch" aria-label="${h(label)}" aria-checked="${!!state.prefs[key]}"></button></div>`).join('');
    updatePushStatus();
  }
  function updatePushStatus() {
    const node = $('#notifications-status'), button = $('#enable-push');
    if (!API) { node.textContent = 'Collega prima Supabase e PitchAPI.'; button.textContent = 'Risultati non configurati'; button.disabled = true; return; }
    if (!ONESIGNAL_ID) { node.textContent = 'Per ricevere notifiche configura OneSignal e il monitor periodico su Supabase.'; button.textContent = 'OneSignal da configurare'; button.disabled = true; return; }
    if (state.notifyEnabled) { node.textContent = 'Notifiche autorizzate sul dispositivo. Richiedono anche il Cron attivo e le REST keys configurate.'; button.textContent = 'Verifica autorizzazione'; button.disabled = false; return; }
    node.textContent = 'Su iPhone aggiungi prima l’app alla schermata Home. Poi abilita le notifiche.';
    button.textContent = 'Attiva notifiche push'; button.disabled = false;
  }
  function oneSignal() {
    if (!ONESIGNAL_ID) return Promise.reject(new Error('OneSignal non configurato'));
    if (onesignalPromise) return onesignalPromise;
    onesignalPromise = new Promise((resolve,reject) => {
      const timeout = setTimeout(() => reject(new Error('OneSignal non risponde.')), 15000);
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      window.OneSignalDeferred.push(async (OS) => {
        try {
          const swPath = new URL('./OneSignalSDKWorker.js', location.href).pathname.replace(/^\/+/, '');
          const scope = new URL('./', location.href).pathname;
          await OS.init({ appId: ONESIGNAL_ID, serviceWorkerPath: swPath, serviceWorkerParam: { scope }, notifyButton: { enable: false } });
          await OS.login(uuid);
          clearTimeout(timeout); resolve(OS);
        } catch (e) { clearTimeout(timeout); reject(e); }
      });
      const script = document.createElement('script'); script.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js'; script.async = true;
      script.onerror = () => { clearTimeout(timeout); reject(new Error('Non riesco a caricare OneSignal.')); };
      document.head.appendChild(script);
    }).catch((e) => { onesignalPromise = null; throw e; });
    return onesignalPromise;
  }
  async function enablePush() {
    if (!ONESIGNAL_ID || !API) return;
    const btn = $('#enable-push'); btn.disabled = true; btn.textContent = 'Configurazione…';
    try {
      const OS = await oneSignal();
      if (!OS.Notifications.isPushSupported()) throw new Error('Push non supportate. Su iPhone installa prima la PWA sulla Home.');
      await OS.Notifications.requestPermission();
      if (!OS.Notifications.permission) throw new Error('Permesso notifiche non concesso.');
      if (!OS.User.PushSubscription.optedIn) await OS.User.PushSubscription.optIn();
      state.notifyEnabled = !!OS.User.PushSubscription.optedIn;
      save('novanta:pitch:push', state.notifyEnabled); syncPrefs();
      showToast('Notifiche autorizzate sul dispositivo');
    } catch (e) { showToast(e.message || 'Errore notifiche'); }
    updatePushStatus();
  }
  function selectDate(day) {
    state.date = day; state.tab = 'all';
    state.pivot = Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${romeDay()}T12:00:00Z`)) / 86400000);
    state.fixtures = []; state.lastFetched = null; renderCalendar(); load();
  }
  function attachEvents() {
    document.addEventListener('click', (e) => {
      const star = e.target.closest('[data-star]'); if (star) return toggleFavorite(star.dataset.star);
      const match = e.target.closest('[data-match]'); if (match) return openMatch(match.dataset.match);
      const day = e.target.closest('[data-day]'); if (day) return selectDate(day.dataset.day);
      const filter = e.target.closest('[data-filter]'); if (filter) { state.filter = filter.dataset.filter; return renderList(); }
      const tab = e.target.closest('[data-section]'); if (tab) return loadSection(tab.dataset.section);
      const opt = e.target.closest('[data-option]'); if (opt) { state.prefs[opt.dataset.option] = !state.prefs[opt.dataset.option]; openSettings(); syncPrefs(); return; }
      if (e.target.closest('#today-button')) return selectDate(romeDay());
      if (e.target.closest('#all-button')) { state.tab = 'all'; return renderList(); }
      if (e.target.closest('#retry-button')) return load();
      if (e.target.closest('#prob-refresh')) return loadProbabilities();
    });
    document.addEventListener('change', (e) => {
      if (e.target.id === 'prob-replay') { state.replayIndex=Number(e.target.value); return renderProbabilities(state.sectionData.probabilities); }
      if (e.target.id === 'heat-choice') { state.heatIndex = Number(e.target.value); return renderSection('heatmaps', state.sectionData.heatmaps); }
    });
    $('#prev-days').addEventListener('click', () => selectDate(offsetDay(state.date, -5)));
    $('#next-days').addEventListener('click', () => selectDate(offsetDay(state.date, 5)));
    $('#tab-all').addEventListener('click', () => { state.tab = 'all'; renderList(); });
    $('#tab-favorites').addEventListener('click', () => { state.tab = 'favorites'; renderList(); });
    $('#tab-settings').addEventListener('click', openSettings);
    $('#settings-button').addEventListener('click', openSettings);
    $('#refresh-button').addEventListener('click', () => load({silent:true}));
    $('#sheet-backdrop').addEventListener('click', closeSheets);
    $('#close-settings').addEventListener('click', closeSheets);
    $('#close-detail').addEventListener('click', closeSheets);
    $('#enable-push').addEventListener('click', enablePush);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheets(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && API) { load({silent:true}); if(state.activeMatch&&state.section==='probabilities')loadProbabilities({quiet:true}); } });
    // Refresh leggero: meno frequente di Sofascore, in linea con l'obiettivo.
    setInterval(() => { if (!document.hidden && API) { if(state.date === romeDay())load({silent:true}); if(state.activeMatch&&state.section==='probabilities'&&!['replay','finished'].includes(state.sectionData.probabilities?.mode))loadProbabilities({quiet:true}); } }, 180000);
  }
  async function init() {
    attachEvents(); render();
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./OneSignalSDKWorker.js').catch(() => {});
    await load();
    if (API) syncPrefs();
    if (API && ONESIGNAL_ID) oneSignal().then((OS) => {
      const active = !!(OS.User.PushSubscription.optedIn && OS.Notifications.permission);
      if (state.notifyEnabled !== active) { state.notifyEnabled = active; save('novanta:pitch:push', active); syncPrefs(); }
    }).catch((e) => console.warn('OneSignal', e));
    const deepLink = new URL(location.href).searchParams.get('match');
    if (deepLink && isMatchId(deepLink) && state.known[deepLink]) openMatch(deepLink);
  }
  init();
})();
