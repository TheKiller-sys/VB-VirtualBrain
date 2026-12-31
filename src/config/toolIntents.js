// src/config/toolIntents.js
// [PR-10 / T9.1] Intención → tool + parámetros. FUENTE ÚNICA.
//
// Antes había CUATRO gates dispersos y una whitelist de 4 de 58 tools
// (ToolIntentDetector.js:12-17), más dos nombres que no existen en el
// catálogo (VolitionEngine.js:392-403 usaba 'serper_search' y 'newsapi').
//
// REGLA DE ORO del PR: toda tool con `write: true` es SIEMPRE autonomous:false.
// El techo duro (escritura sólo con confirmación HTTP) NO se toca.
//
// Catálogo verificado contra src/modules/APIControlCenter.js (57 tools).

/** Extractores declarados (evita 53/58 tools con {query:<texto entero>}). */
const EXTRACT = {
    query(text) {
        return String(text || '')
            .replace(/^(busca|buscar|búscame|encuentra|dime|qué es|que es|quién es|quien es|cómo|como)\s+/i, '')
            .replace(/[?¿!¡]+/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    },
    expr(text) {
        // Debe contener un operador Y un dígito: así no captura el espacio
        // suelto de "cuanto es 2+2" (el primer run de la clase era " ").
        const s = String(text || '').replace(/×/g, '*').replace(/÷/g, '/');
        const m = s.match(/(\d[\d.,\s]*[-+*/^()][\d.,\s()+\-*/^]*\d|\d)/);
        if (!m) return null;
        const clean = m[0].trim();
        return clean.length >= 3 && /\d/.test(clean) && /[-+*/^]/.test(clean) ? clean : null;
    },
    url(text) {
        const m = String(text || '').match(/https?:\/\/[^\s"'<>]+/i);
        return m ? m[0] : null;
    },
    domain(text) {
        const m = String(text || '').match(/\b([a-z0-9][a-z0-9-]{1,62}\.(?:com|net|org|io|dev|es|co|info|edu|gov))\b/i);
        return m ? m[1].toLowerCase() : null;
    },
    topic(text) {
        return EXTRACT.query(text);
    },
    text(text) {
        return String(text || '').trim();
    },
};

/**
 * TOOL_INTENTS: intención → tool + parámetros.
 * `autonomous: true` sólo en tools de LECTURA.
 * `slots` — parámetros que hay que rellenar.
 * `extract` — nombre del extractor en EXTRACT.
 * `from` — qué deseo/intención puede dispararla (para el camino autónomo).
 */
export const TOOL_INTENTS = Object.freeze({
    // ---------------- lectura: búsqueda / información ----------------
    web_search:        { autonomous: true, slots: ['query'],    extract: 'query',  from: ['CURIOSITY', 'pregunta_info'] },
    get_news:          { autonomous: true, slots: ['country'],  from: ['SOCIAL', 'noticias'] },
    get_weather:       { autonomous: true, slots: ['city'],     from: ['CURIOSITY', 'clima'] },
    wikipedia_summary: { autonomous: true, slots: ['topic'],    extract: 'topic',  from: ['LEARNING', 'definicion'] },
    dictionary:        { autonomous: true, slots: ['word'],     extract: 'topic',  from: ['LEARNING', 'definicion'] },
    math_eval:         { autonomous: true, slots: ['expression'], extract: 'expr', from: ['calculo'] },
    translate:         { autonomous: true, slots: ['text'],     extract: 'text',   from: ['traduccion'] },
    fetch_url:         { autonomous: true, slots: ['url'],      extract: 'url',    from: ['CURIOSITY', 'url'] },
    rss_fetch:         { autonomous: true, slots: ['url'],      extract: 'url',    from: ['CURIOSITY', 'feed'] },
    hackernews_top:    { autonomous: true, slots: [],           from: ['CURIOSITY', 'tecnologia'] },
    github_search:     { autonomous: true, slots: ['query'],    extract: 'query',  from: ['ACHIEVEMENT', 'codigo'] },
    github_repo_info:  { autonomous: true, slots: ['repo'],     extract: 'topic',  from: ['ACHIEVEMENT', 'codigo'] },
    npm_search:        { autonomous: true, slots: ['query'],    extract: 'query',  from: ['ACHIEVEMENT', 'codigo'] },
    stackexchange_search: { autonomous: true, slots: ['query'], extract: 'query',  from: ['ACHIEVEMENT', 'codigo'] },
    youtube_search:    { autonomous: true, slots: ['query'],    extract: 'query',  from: ['CURIOSITY', 'video'] },
    youtube_transcript:{ autonomous: true, slots: ['url'],      extract: 'url',    from: ['LEARNING', 'video'] },
    reddit_search:     { autonomous: true, slots: ['query'],    extract: 'query',  from: ['SOCIAL', 'opinion'] },
    unsplash_search:   { autonomous: true, slots: ['query'],    extract: 'query',  from: ['CURIOSITY', 'imagen'] },
    exchange_rate:     { autonomous: true, slots: ['from', 'to'], from: ['CURIOSITY', 'finanzas'] },
    crypto_price:      { autonomous: true, slots: ['coin'],     extract: 'topic',  from: ['CURIOSITY', 'finanzas'] },
    dns_lookup:        { autonomous: true, slots: ['domain'],   extract: 'domain', from: ['CURIOSITY', 'red'] },
    whois_lookup:      { autonomous: true, slots: ['domain'],   extract: 'domain', from: ['CURIOSITY', 'red'] },
    http_healthcheck:  { autonomous: true, slots: ['url'],      extract: 'url',    from: ['CURIOSITY', 'red'] },
    maps_geocode:      { autonomous: true, slots: ['address'],  extract: 'topic',  from: ['CURIOSITY', 'lugar'] },
    maps_route:        { autonomous: true, slots: ['origin', 'destination'], from: ['CURIOSITY', 'ruta'] },
    mapbox_reverse:    { autonomous: true, slots: ['lat', 'lon'], from: ['CURIOSITY', 'lugar'] },
    mapbox_geocode:    { autonomous: true, slots: ['query'],    extract: 'query',  from: ['CURIOSITY', 'lugar'] },
    mapbox_nearby:     { autonomous: true, slots: ['query'],    extract: 'query',  from: ['CURIOSITY', 'lugar'] },
    haveibeenpwned_check: { autonomous: true, slots: ['email'], from: ['CURIOSITY', 'seguridad'] },
    get_current_time:  { autonomous: true, slots: [],           from: ['tiempo'] },
    calendar_list_events: { autonomous: true, slots: [],        from: ['AGENDA'] },
    gmail_list_inbox:  { autonomous: true, slots: [],           from: ['SOCIAL', 'correo'] },
    gmail_search:      { autonomous: true, slots: ['query'],    extract: 'query',  from: ['SOCIAL', 'correo'] },
    gmail_read_message: { autonomous: true, slots: ['id'],      from: ['SOCIAL', 'correo'] },
    drive_list_files:  { autonomous: true, slots: [],           from: ['AGENDA', 'archivos'] },
    drive_read_file:   { autonomous: true, slots: ['fileId'],   from: ['AGENDA', 'archivos'] },
    sheets_read_range:{ autonomous: true, slots: ['range'],    from: ['AGENDA', 'datos'] },
    tasks_list:        { autonomous: true, slots: [],           from: ['AGENDA', 'tareas'] },
    contacts_search:   { autonomous: true, slots: ['query'],    extract: 'query',  from: ['SOCIAL', 'contacto'] },
    notion_query:      { autonomous: true, slots: [],           from: ['AGENDA', 'notas'] },

    // ---------------- escritura: NUNCA autónoma ----------------
    calendar_create_event: { autonomous: false, write: true },
    calendar_update_event: { autonomous: false, write: true },
    calendar_delete_event: { autonomous: false, write: true },
    email_send:            { autonomous: false, write: true },
    gmail_create_draft:    { autonomous: false, write: true },
    sheets_append_row:     { autonomous: false, write: true },
    tasks_create:          { autonomous: false, write: true },
    notion_create_page:    { autonomous: false, write: true },
    notion_update_page:    { autonomous: false, write: true },
    notion_delete_page:    { autonomous: false, write: true },
    slack_post_message:    { autonomous: false, write: true },
    discord_send_message:  { autonomous: false, write: true },
    telegram_send_message: { autonomous: false, write: true },
    webhook_post:          { autonomous: false, write: true },
    todoist_create_task:   { autonomous: false, write: true },
    trello_create_card:    { autonomous: false, write: true },
    obsidian_write_note:   { autonomous: false, write: true },
});

/** Set derivado de tools autónomas (T9.6: whitelist DERIVADA, no literal). */
export const AUTONOMOUS_TOOLS = Object.freeze(
    Object.entries(TOOL_INTENTS)
        .filter(([, v]) => v.autonomous === true)
        .map(([k]) => k)
);

/** ¿Es autónoma esta tool? */
export function isAutonomous(toolName) {
    return TOOL_INTENTS[toolName]?.autonomous === true;
}

/** Tool que corresponde a un deseo/drive (camino autónomo). */
export function toolForDrive(drive) {
    const upper = String(drive || '').toUpperCase();
    for (const [name, spec] of Object.entries(TOOL_INTENTS)) {
        if (!spec.autonomous) continue;
        if (Array.isArray(spec.from) && spec.from.includes(upper)) return name;
    }
    return null;
}

/** Extrae los slots de una tool a partir del texto. */
export function extractSlots(toolName, text) {
    const spec = TOOL_INTENTS[toolName];
    if (!spec) return {};
    const out = {};
    const ex = spec.extract ? EXTRACT[spec.extract] : null;
    const value = ex ? ex(text) : null;
    if (spec.slots && spec.slots.length > 0 && value != null) {
        out[spec.slots[0]] = value;
    }
    return out;
}

export { EXTRACT };
