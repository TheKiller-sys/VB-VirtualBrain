// src/core/tools/SlotFiller.js — V1.0.0
// [PR-10 / T9.4] añade extractores declarados en TOOL_INTENTS + validación
// contra el esquema real de la tool.
import { TOOL_INTENTS, EXTRACT } from '../../config/toolIntents.js';
import { systemCore } from '../SystemCore.js';
const COUNTRY_ALIASES={'colombia':'co','mexico':'mx','argentina':'ar','chile':'cl','peru':'pe','venezuela':'ve','ecuador':'ec','bolivia':'bo','uruguay':'uy','paraguay':'py','espana':'es','usa':'us','brasil':'br','canada':'ca','reino unido':'gb','francia':'fr','alemania':'de','italia':'it','portugal':'pt','japon':'jp','china':'cn','india':'in','rusia':'ru','australia':'au'};
const STOP=new Set(['el','la','los','las','un','una','de','del','en','para','por','con','sin','y','o','que','como','cuando','donde','hoy','manana','ayer','clima','tiempo','temperatura','grados','lluvia','sol','nieve','hace','esta','va','ser','noticias','noticia','hora','busca','buscar','dime']);
function clean(s){return String(s||'').replace(/\s+/g,' ').trim();}
function city(txt){
  const m=txt.match(/\b(?:en|de|para|cerca de|desde)\s+([A-Z][a-zA-Z\u00C0-\u017F]+(?:\s+[A-Z][a-zA-Z\u00C0-\u017F]+){0,2})/);
  if(m&&m[1])return m[1].trim();
  for(const w of txt.split(/\s+/)){const c=w.replace(/[^a-zA-Z\u00C0-\u017F]/g,'');if(!c)continue;if(STOP.has(c.toLowerCase()))continue;if(/^[A-Z]/.test(c)&&c.length>=3)return c;}
  return null;
}
function country(txt){const l=txt.toLowerCase();for(const[a,c]of Object.entries(COUNTRY_ALIASES)){if(l.includes(a))return c;}return null;}
function query(txt){let q=clean(txt);q=q.replace(/^(busca|buscar|encuentra|dime|que es|quien es|como)\s+/i,'');return q.replace(/[?¿!¡]+/g,'').trim();}
function rango(txt){
  const t=txt.toLowerCase();const s=new Date();s.setHours(0,0,0,0);
  if(/\bhoy\b/.test(t)){const e=new Date(s);e.setHours(23,59,59,999);return{from:s.toISOString(),to:e.toISOString()};}
  if(/\bmanana\b/.test(t)){const a=new Date(s);a.setDate(a.getDate()+1);const e=new Date(a);e.setHours(23,59,59,999);return{from:a.toISOString(),to:e.toISOString()};}
  const e=new Date(s);e.setDate(e.getDate()+7);e.setHours(23,59,59,999);return{from:s.toISOString(),to:e.toISOString()};
}
const FILLERS={
  get_weather(t,a){var c=null;if(a&&Array.isArray(a.entities)){var BAD=new Set(["tiempo","clima","temperatura","grados","lluvia","sol","nieve","calor","frio","hace","esta","va","ser","que","como","cuando","donde"]);for(var i=a.entities.length-1;i>=0;i--){var e=a.entities[i];if(typeof e==="string"&&e.length>=2&&!BAD.has(e.toLowerCase())&&!STOP.has(e.toLowerCase())){c=e;break;}}}if(!c){var m=t.match(/\b(?:en|de|para|cerca de|desde)\s+([A-Za-z\u00C0-\u017F]{3,})/i);if(m)c=m[1];}if(!c)return{ok:false,needClarification:"¿De que ciudad quieres el clima?"};return{ok:true,args:{city:c}};},
  get_news(t){const c=country(t),q=query(t);if(c)return{ok:true,args:{country:c}};if(q&&q.length>=3)return{ok:true,args:{query:q}};return{ok:false,needClarification:'¿De que pais o tema quieres las noticias?'};},
  web_search(t){const q=query(t);if(!q||q.length<3)return{ok:false,needClarification:'¿Que quieres que busque en la web?'};return{ok:true,args:{query:q}};},
  calendar_list_events(t){return{ok:true,args:rango(t)};},
  notion_query(){const id=process.env.NOTION_DATABASE_ID||process.env.NOTION_DEFAULT_DATABASE_ID;if(!id)return{ok:false,needClarification:'Notion no configurado.'};return{ok:true,args:{database_id:id}};},
};
// [PR-10 / T9.4] SLOT FILLER HONESTO.
// Antes: cualquier tool sin extractor recibía {query: <texto entero>} → 53 de
// 58 tools con parámetros crudos y el dispatcher las ejecutaba "a ciegas".
// Ahora: si no hay extractor, se valida contra el esquema REAL de la tool
// (APIControlCenter), y si faltan obligatorios se devuelve needClarification.
function _schemaOf(n) {
  try {
    const cc = systemCore?.modules?.get?.('apiControlCenter');
    const tools = cc?.listAvailableTools?.() || [];
    const t = tools.find(x => x.name === n);
    if (t?.parameters?.required) return t.parameters;
  } catch (_) {}
  return null;
}

function _validate(n, args) {
  const schema = _schemaOf(n);
  if (!schema || !Array.isArray(schema.required)) return { ok: true };
  const missing = schema.required.filter(k => args?.[k] === undefined || args?.[k] === null || args?.[k] === '');
  if (missing.length > 0) {
    return { ok: false, needClarification: `Faltan parámetros obligatorios para ${n}: ${missing.join(', ')}` };
  }
  return { ok: true };
}

export function fillSlots(n,t,a=null){
  const f=FILLERS[n];
  if(f){
    try{ return f(clean(t),a); }catch(e){ return {ok:false,needClarification:'Error: '+e.message}; }
  }
  // [PR-10 / T9.4] Sin filler específico: usar el extractor DECLARADO en
  // TOOL_INTENTS (fuente única) antes de rendirse. Antes cualquier tool sin
  // extractor recibía {query:<texto entero>}.
  let guess={};
  let hadDeclaredExtractor=false;
  let extractorFailed=false;
  try{
    const spec=TOOL_INTENTS[n];
    if(spec&&spec.extract&&Array.isArray(spec.slots)&&spec.slots.length>0){
      hadDeclaredExtractor=true;
      const ex=EXTRACT[spec.extract];
      const val=ex?ex(clean(t)):null;
      if(val!=null&&val!=='')guess[spec.slots[0]]=val;
      else extractorFailed=true;
    }
  }catch(_){}

  // [PR-10 / T9.4] El extractor declarado falló (p.ej. youtube_transcript sin
  // URL en el texto): NO se tapa con un {query: texto entero} genérico. Se pide
  // el parámetro que falta.
  if(extractorFailed){
    const slot=TOOL_INTENTS[n]?.slots?.[0]||'parámetro';
    return {ok:false,needClarification:`Necesito ${slot} para ${n}.`};
  }

  if(Object.keys(guess).length===0){
    const q=query(t);
    if(q&&q.length>=3)guess.query=q;
  }

  const v=_validate(n,guess);
  if(!v.ok)return v;
  // Con extractor declarado (TOOL_INTENTS) los slots están completos por
  // contrato. Sin extractor Y sin esquema no se ejecuta "a ciegas".
  if(hadDeclaredExtractor&&Object.keys(guess).length>0)return {ok:true,args:guess};
  if(!_schemaOf(n))return {ok:false,needClarification:`No hay extractor para ${n}; dime los parámetros.`};
  return {ok:true,args:guess};
}
export function supportedTools(){return Object.keys(FILLERS);}
