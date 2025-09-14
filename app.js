// app.js - lógica principal (modo demo si no pones FRED API key)
(async function(){
  const grid = document.getElementById('grid');
  const lastUpdatedEl = document.getElementById('last-updated');
  const forceBtn = document.getElementById('force-refresh');

  function todayKey(){ return new Date().toISOString().slice(0,10); }

  function saveCache(key, data){
    localStorage.setItem(key, JSON.stringify({date: todayKey(), data}));
  }
  function loadCache(key){
    const raw = localStorage.getItem(key);
    if(!raw) return null;
    try{
      const o = JSON.parse(raw);
      if(o.date === todayKey()) return o.data;
    }catch(e){ return null; }
    return null;
  }

  async function fetchFred(seriesId){
    const key = CONFIG.FRED_API_KEY;
    if(!key) throw new Error("FRED_API_KEY_VACIA");
    const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${seriesId}&api_key=${key}&file_type=json&frequency=d`;
    const res = await fetch(url);
    if(!res.ok) throw new Error("FRED error "+res.status);
    const json = await res.json();
    return json.observations || [];
  }

  async function computeIndicator(id, definition){
    // If no API key provided, return demo stable values so the dashboard shows something.
    if(!CONFIG.FRED_API_KEY || CONFIG.FRED_API_KEY.startsWith("REPLACE")){
      // Demo values chosen to show "Verde" estable by default
      const demo = {
        "2y10y_spread": { value: 60, meta: {date: todayKey()} }, // bps
        "ted_spread": { value: 15, meta: {date: todayKey()} }, // bps
        "mmf_assets_drop_weekly": { value: 0.005, meta: {date: todayKey()} }, // 0.5% weekly drop
        "m2_yoy": { value: 0.07, meta: {date: todayKey()} }, // 7% YoY
        "fed_assets": { value: 0.02, meta: {date: todayKey()} } // 2% YoY
      };
      if(demo[id]) return demo[id];
    }

    // Real mode: minimal, mainly for DGS10-DGS2 computed spread in bps
    if(definition.type === 'fred'){
      const series = definition.fred[0];
      const cacheKey = `fred_${series}_${todayKey()}`;
      let observations = loadCache(cacheKey);
      if(!observations){
        observations = await fetchFred(series);
        saveCache(cacheKey, observations);
      }
      // take last numeric daily value
      for(let i=observations.length-1;i>=0;i--){
        if(observations[i].value && observations[i].value !== "."){
          const v = parseFloat(observations[i].value);
          return { value: v, meta: { date: observations[i].date } };
        }
      }
      return { value: null, meta: {} };
    } else if(definition.type === 'computed'){
      const [s1,s2] = definition.fred;
      const c1 = loadCache(`fred_${s1}_${todayKey()}`) || await fetchFred(s1).then(d=>{ saveCache(`fred_${s1}_${todayKey()}`, d); return d; });
      const c2 = loadCache(`fred_${s2}_${todayKey()}`) || await fetchFred(s2).then(d=>{ saveCache(`fred_${s2}_${todayKey()}`, d); return d; });
      function lastNumeric(arr){
        for(let i=arr.length-1;i>=0;i--){
          if(arr[i].value && arr[i].value !== ".") return {v:parseFloat(arr[i].value), date:arr[i].date};
        }
        return {v:null,date:null};
      }
      const a = lastNumeric(c1);
      const b = lastNumeric(c2);
      if(a.v==null || b.v==null) return {value:null, meta:{}};
      const spread_bps = (a.v - b.v) * 100; // percentage points -> bps
      return { value: spread_bps, meta: { date: a.date } };
    }
    return { value: null, meta: {} };
  }

  function statusFor(indicatorId, def, val){
    if(val==null) return {color:'grey', label:'sin datos'};
    const t = def.thresholds || {};
    // 3-type threshold: if thresholds have green & orange assume numeric compare (bps or fraction depending on series)
    if('green' in t && 'orange' in t){
      if(val > t.green) return {color:'green', label:'Estable'};
      if(val > t.orange) return {color:'orange', label:'Alerta'};
      return {color:'red', label:'Contracción'};
    }
    // mmf weekly drop thresholds
    if('greenDropWeekly' in t){
      const pctDrop = val; // expected fraction (0.01 = 1%)
      if(pctDrop < t.greenDropWeekly) return {color:'green', label:'Estable'};
      if(pctDrop < t.orangeDropWeekly) return {color:'orange', label:'Alerta'};
      return {color:'red', label:'Contracción'};
    }
    if('dropYoYGreen' in t){
      // val expected YoY fraction (positive = growth, negative = drop)
      if(val > t.dropYoYGreen) return {color:'green', label:'Estable'};
      if(val > t.dropYoYOrange) return {color:'orange', label:'Alerta'};
      return {color:'red', label:'Contracción'};
    }
    return {color:'orange', label:'Desconocido'};
  }

  function renderCard(id, def, computed, status){
    const card = document.createElement('div');
    card.className='card';
    const name = document.createElement('div'); name.className='indicator-name'; name.textContent = id;
    const val = document.createElement('div'); val.className='indicator-value'; val.textContent = (computed.value==null? '—' : (typeof computed.value === 'number' ? computed.value.toFixed(4) : computed.value));
    const desc = document.createElement('div'); desc.className='indicator-desc'; desc.textContent = def.description || '';
    const st = document.createElement('div'); st.className = `status ${status.color}`; st.textContent = status.label;
    card.appendChild(name); card.appendChild(val); card.appendChild(desc); card.appendChild(st);
    return card;
  }

  async function runFetch(force=false){
    try{
      const lastCache = localStorage.getItem('dashboard_last_fetch_date');
      if(!force && CONFIG.ALLOW_FETCH_ONCE_PER_DAY && lastCache === todayKey()){
        lastUpdatedEl.textContent = `Última actualización: ${localStorage.getItem('dashboard_last_fetch_time') || 'hoy (cache)'}`;
        const snap = localStorage.getItem('dashboard_snapshot');
        if(snap){
          const data = JSON.parse(snap);
          grid.innerHTML='';
          for(const id of Object.keys(data)){
            const item = data[id];
            const card = renderCard(id, CONFIG.SERIES[id], {value:item.value}, {color:item.color,label:item.label});
            grid.appendChild(card);
          }
          return;
        }
      }

      const results = {};
      grid.innerHTML = '<p>Cargando datos…</p>';
      for(const id of Object.keys(CONFIG.SERIES)){
        try{
          const def = CONFIG.SERIES[id];
          const computed = await computeIndicator(id, def);
          const status = statusFor(id, def, computed.value);
          results[id] = {value: computed.value, status, meta: computed.meta};
        }catch(e){
          results[id] = {value:null, status:{color:'grey',label:'err'}, meta:{}};
          console.error('Err fetching', id, e);
        }
      }

      grid.innerHTML='';
      for(const id of Object.keys(CONFIG.SERIES)){
        const def = CONFIG.SERIES[id];
        const item = results[id];
        const card = renderCard(id, def, {value:item.value}, {color:item.status.color,label:item.status.label});
        grid.appendChild(card);
      }

      const snapshot = {};
      for(const k of Object.keys(results)){
        snapshot[k] = {value: results[k].value, color: results[k].status.color, label: results[k].status.label};
      }
      localStorage.setItem('dashboard_snapshot', JSON.stringify(snapshot));
      localStorage.setItem('dashboard_last_fetch_date', todayKey());
      localStorage.setItem('dashboard_last_fetch_time', new Date().toLocaleString());
      lastUpdatedEl.textContent = `Última actualización: ${new Date().toLocaleString()}`;
    }catch(e){
      grid.innerHTML = '<p>Error cargando datos. Revisa consola y configuración de keys.</p>';
      console.error(e);
    }
  }

  forceBtn.addEventListener('click', ()=> runFetch(true));
  runFetch(false);

  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('sw.js').then(()=>console.log('SW registrado')).catch(()=>{});
  }
})();
