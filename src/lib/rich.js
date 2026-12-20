/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { uploadNewsletter } from './newsletter-upload.js'


async function relayRich(suki, jid, message, options = {}) {
   const { store, ...relayOptions } = options;
   const sentId = await suki.relayMessage(jid, message, relayOptions);
   const id = typeof sentId === 'string' ? sentId : (sentId?.key?.id ?? sentId?.id);
   if (store && id) {
      try {
         store.putMessage({
            key: { remoteJid: jid, fromMe: true, id },
            message,
            messageTimestamp: Math.floor(Date.now() / 1000),
         });
      } catch {}
   }
   return sentId;
}

/**
 * Mengambil inline entity dari teks dan ubah jadi tag {{KEY}}...{{/KEY}}.
 * Format yang dikenali:
 * - [label](url)               hyperlink (awali url dengan ! kalau tidak trusted)
 * - [](url)                    citation
 * - [expr|w|h|fontH|pad]<url>  latex
 * - [fallback]{VIEWER_NAME}    nilai yang di-resolve client. Isi di dalam {} = value_type, pilihannya: 'VIEWER_NAME'
 *
 * @param {string} text - Teks mentah.
 * @param {Object} [options]
 * @param {boolean} [options.extract=true] - false = lewati semua proses, teks dikembalikan apa adanya.
 * @param {boolean} [options.hyperlink=true] - Proses [label](url).
 * @param {boolean} [options.citation=true] - Proses [](url).
 * @param {boolean} [options.latex=true] - Proses [expr]<url>.
 * @returns {{ text: string, ie: Object[], inline_entities: Object[] }}
 */
function extractIE(text, { extract = true, hyperlink = true, citation = true, latex = true } = {}) {
   if (!extract) {
      return {
         text,
         ie: [],
         inline_entities: [],
      };
   }
   const createIE = (type, ie) => {
      if (type == 'resolved_value') {
         return {
            key: ie.key,
            metadata: {
               value_type: ie.value_type,
               __typename: 'GenAIClientResolvedValueItem',
            },
         };
      }
      if (type == 'hyperlink') {
         return {
            key: ie.key,
            metadata: {
               display_name: ie.text,
               is_trusted: ie.is_trusted,
               url: ie.url,
               __typename: 'GenAIInlineLinkItem',
            },
         };
      }
      if (type == 'citation') {
         return {
            key: ie.key,
            metadata: {
               reference_id: ie.reference_id,
               reference_url: ie.url,
               reference_title: ie.url,
               reference_display_name: ie.url,
               sources: [],
               __typename: 'GenAISearchCitationItem',
            },
         };
      }
      if (type == 'latex') {
         return {
            key: ie.key,
            metadata: {
               latex_expression: ie.text,
               latex_image: {
                  url: ie.url,
                  width: Number(ie.width) || 100,
                  height: Number(ie.height) || 100,
               },
               font_height: Number(ie.font_height) || 83.333333333333,
               padding: Number(ie.padding) || 15,
               __typename: 'GenAILatexItem',
            },
         };
      }
   };

   let ie = [];
   let inline_entities = [];
   let result = '';
   let last = 0;
   let resolved_index = 0;
   let citation_index = 1;
   let hyperlink_index = 0;
   let latex_index = 0;
   let stack = [];

   for (let i = 0; i < text.length; i++) {
      if (text[i] == '[' && text[i - 1] != '\\') {
         stack.push(i);
      } else if (text[i] == ']' && (text[i + 1] == '(' || text[i + 1] == '<' || text[i + 1] == '{')) {
         let start = stack.pop();
         if (start == null) continue;
         
         let open = text[i + 1];
         let close = open == '(' ? ')' : open == '<' ? '>' : '}';
         let type = open == '(' ? 'link' : open == '<' ? 'latex' : 'resolved_value';
         let end = i + 2;
         let depth = 1;

         while (end < text.length && depth) {
            if (text[end] == open && text[end - 1] != '\\') depth++;
            else if (text[end] == close && text[end - 1] != '\\') depth--;
            end++;
         }

         if (depth) continue;
         let raw = text.slice(start + 1, i).trim();
         let url = text.slice(i + 2, end - 1).trim();

         let key;
         let tag;
         let data;

         if (type == 'latex') {
            if (!latex) continue;
            let [txt = '', width = null, height = null, font_height = null, padding = null] = raw.split('|');

            key = `\u0049\u0054\u0053\u0055\u004B\u0049_LATEX_${latex_index++}`;
            tag = `{{${key}}}${txt || 'image'}{{/${key}}}`;

            data = {
               type: 'latex',
               ie: {
                  key,
                  text: txt,
                  url,
                  width,
                  height,
                  font_height,
                  padding,
               },
            };
         } else if (type == 'resolved_value') {
            if (!url) continue;
            key = `\u0049\u0054\u0053\u0055\u004B\u0049_VAR_${resolved_index++}`;
            tag = `{{${key}}}${raw}{{/${key}}}`;

            data = {
               type: 'resolved_value',
               ie: {
                  key,
                  text: raw,
                  value_type: url,
               },
            };
         } else if (raw) {
            if (!hyperlink) continue;
            const trusted = !url.startsWith('!');

            if (!trusted) {
               url = url.slice(1);
            }

            key = `\u0049\u0054\u0053\u0055\u004B\u0049_HYPERLINK_${hyperlink_index++}`;
            tag = `{{${key}}}${url}{{/${key}}}`;

            data = {
               type: 'hyperlink',
               ie: {
                  key,
                  text: raw,
                  url,
                  is_trusted: trusted,
               },
            };
         } else {
            if (!citation) continue;
            key = `\u0049\u0054\u0053\u0055\u004B\u0049_CITATION_${citation_index - 1}`;
            tag = `{{${key}}}${url}{{/${key}}}`;

            data = {
               type: 'citation',
               ie: {
                  reference_id: citation_index++,
                  key,
                  text: '',
                  url,
               },
            };
         }

         result += text.slice(last, start) + tag;
         last = end;
         ie.push(data);
         const entity = createIE(data.type, data.ie);
         if (entity) {
            inline_entities.push(entity);
         }
         i = end - 1;
      }
   }
   result += text.slice(last);
   return {
      text: result,
      ie,
      inline_entities,
   };
}

/**
 * Resolve semua Promise dalam array / object secara rekursif.
 *
 * @param {any} input - Value, Promise, array, atau object yang isinya bisa Promise.
 * @returns {Promise<any>} Struktur hasil resolve.
 */
async function waitAllPromises(input) {
   const isPromise = (v) => v && typeof v.then === 'function';
   const isObject = (v) => v && typeof v === 'object';

   const deep = async (v) => {
      if (isPromise(v)) return deep(await v);
      if (Array.isArray(v)) return Promise.all(v.map(deep));
      if (isObject(v)) {
         const entries = await Promise.all(Object.entries(v).map(async ([k, val]) => [k, await deep(val)]));
         return Object.fromEntries(entries);
      }
      return v;
   };

   return deep(await input);
}

class AIRichError extends Error {
   /**
    * @param {string} message - Pesan error.
    * @param {string} code - Kode error (contoh: 'ITEM_NOT_FOUND').
    * @param {Object} [meta={}] - Data tambahan, di-assign langsung ke error.
    */
   constructor(message, code, meta = {}) {
      super(message);
      this.name = 'AIRichError';
      this.code = code;
      Object.assign(this, meta);
   }
}

class ItemNotFoundError extends AIRichError {
   /**
    * @param {string} id - ID yang dicari tapi tidak ada.
    * @param {string[]} [availableIds=[]] - Daftar ID yang tersedia.
    */
   constructor(id, availableIds = []) {
      super(`Item id "${id}" not found${availableIds.length ? ` (available: ${availableIds.join(', ')})` : ' (no items have an id yet)'}`, 'ITEM_NOT_FOUND', {
         id,
         availableIds
      });
      this.name = 'ItemNotFoundError';
   }
}

class DuplicateIdError extends AIRichError {
   /**
    * @param {string} id - ID yang sudah dipakai node lain.
    */
   constructor(id) {
      super(`Item id "${id}" already exists`, 'DUPLICATE_ID', {
         id
      });
      this.name = 'DuplicateIdError';
   }
}

class InvalidTargetError extends AIRichError {
   /**
    * @param {string} message - Pesan error.
    * @param {Object} [meta={}] - Data konteks target.
    */
   constructor(message, meta = {}) {
      super(message, 'INVALID_TARGET', meta);
      this.name = 'InvalidTargetError';
   }
}

class ContentValidationError extends AIRichError {
   /**
    * @param {string} message - Pesan error.
    * @param {Object} [meta={}] - Data konteks validasi.
    */
   constructor(message, meta = {}) {
      super(message, 'CONTENT_VALIDATION', meta);
      this.name = 'ContentValidationError';
   }
}

const HTML_APP_BRIDGE = 'AndroidBridge';
const HTML_APP_MESSAGE_CEILING = 1024 * 1024;
const HTML_APP_BYTE_BUDGET = 960 * 1024;

function wireBytes(html) {
   return Buffer.byteLength(
      JSON.stringify(String(html)).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')),
      'utf-8'
   );
}

const HTML_STORAGE_APIS = ['localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'caches'];

const stripHtmlCommentsAndDataUris = (html) => html
   .replace(/<!--[\s\S]*?-->/g, '')
   .replace(/data:[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]*;base64,[A-Za-z0-9+/=]+/gi, 'data:');

const hasHtmlVisibilityGuard = (source) => /document\.(hidden|visibilityState)|visibilitychange|IntersectionObserver|cancelAnimationFrame|clearInterval/.test(source);

function checkHtmlApp(html, { height, maxBytes = HTML_APP_BYTE_BUDGET } = {}) {
   if (typeof html !== 'string') {
      throw new TypeError('checkHtmlApp requires an HTML string');
   }

   const bytes = Buffer.byteLength(html, 'utf-8');
   const wire = wireBytes(html);
   const source = stripHtmlCommentsAndDataUris(html);
   const problems = [];
   const warnings = [];

   if (wire > maxBytes) {
      problems.push(`${Math.round(wire / 1024)}KB on the wire, over the ${Math.round(maxBytes / 1024)}KB budget — a message past ${Math.round(HTML_APP_MESSAGE_CEILING / 1024)}KB is dropped by the receiving client`);
   }

   if (wire > bytes * 1.15) {
      warnings.push(`escaping inflates this page from ${Math.round(bytes / 1024)}KB to ${Math.round(wire / 1024)}KB — non-ASCII characters are rewritten as \\uXXXX`);
   }

   const remote = [...source.matchAll(/\b(?:src|href)\s*=\s*["']?(https?:)?\/\//gi)];
   if (remote.length) {
      problems.push(`${remote.length} remote subresource${remote.length === 1 ? '' : 's'} — opaque origin has no HTTP access; embed as data: URIs instead`);
   }

   if (/\bfetch\s*\(|XMLHttpRequest|navigator\.sendBeacon|new\s+EventSource/.test(source)) {
      problems.push('HTTP stack calls (fetch, XHR, sendBeacon, EventSource) are blocked in the WebView opaque origin');
   }

   const socket = /new\s+WebSocket/.test(source);
   const peer = /RTCPeerConnection/.test(source);
   if (socket && !/wss:\/\//.test(source)) {
      problems.push('WebSocket requires wss:// (cleartext ws:// is rejected)');
   }
   if ((socket || peer) && !hasHtmlVisibilityGuard(source)) {
      warnings.push('live WebSocket/WebRTC connection without visibilitychange cleanup');
   }

   const storage = HTML_STORAGE_APIS.filter((api) => source.includes(api));
   if (storage.length) {
      problems.push(`${storage.join(', ')} throws SecurityError in an opaque origin`);
   }

   if (/crypto\.subtle/.test(source)) {
      problems.push('crypto.subtle requires a secure context and is unavailable in this WebView');
   }

   const rafLoop = /requestAnimationFrame/.test(source);
   const interval = /setInterval\s*\(/.test(source);
   if ((rafLoop || interval) && !hasHtmlVisibilityGuard(source)) {
      problems.push('animation or timer loop without document.hidden / IntersectionObserver guard keeps running off-screen');
   }

   const reportsHeight = /AndroidBridge\s*\.\s*updateSize/.test(source);
   if (height === undefined && !reportsHeight) {
      const pinned = /(?:html|body)[^{}]*\{[^{}]*height\s*:\s*\d/i.test(source);
      if (!pinned) {
         warnings.push('no height settled — pass height or androidBridge, or call AndroidBridge.updateSize(h)');
      }
   }

   if (/aspect-ratio\s*:/i.test(source)) {
      warnings.push('aspect-ratio makes height depend on width and can cause layout shudder');
   }

   if (/<canvas[^>]*style\s*=\s*["'][^"']*height\s*:\s*auto/i.test(source)) {
      warnings.push('canvas with height:auto resizes with bubble; give it explicit pixel dimensions');
   }

   const dataUris = [...html.matchAll(/data:[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]*;base64,([A-Za-z0-9+/=]+)/gi)];
   const embedded = dataUris.reduce((total, match) => total + match[1].length, 0);
   if (embedded > bytes * 0.6 && dataUris.length) {
      warnings.push(`${Math.round(embedded / 1024)}KB of the page is embedded media — watch the 960KB wire budget`);
   }

   return { ok: problems.length === 0, bytes, wireBytes: wire, embeddedBytes: embedded, problems, warnings };
}

function lockHeight(height) {
   const px = Number(height);
   if (!Number.isFinite(px) || px <= 0) {
      throw new TypeError('height must be a positive number of pixels');
   }
   return '<style>html,body{margin:0;padding:0;height:' + px + 'px;max-height:' + px + 'px;overflow:hidden}'
      + '#__wrap{height:' + px + 'px;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y}</style>'
      + '<script>document.addEventListener("DOMContentLoaded",function(){'
      + 'var w=document.createElement("div");w.id="__wrap";'
      + 'while(document.body.firstChild)w.appendChild(document.body.firstChild);'
      + 'document.body.appendChild(w)});<' + '/script>';
}

function autoHeight({ min = 60, max = 900, settleMs = 120, maxReports = 48 } = {}) {
   const low = Number(min);
   const high = Number(max);
   const wait = Number(settleMs);
   const cap = Number(maxReports);
   if (!Number.isFinite(low) || low <= 0) {
      throw new TypeError('autoHeight min must be a positive number of pixels');
   }
   if (!Number.isFinite(high) || high <= low) {
      throw new TypeError('autoHeight max must be greater than min');
   }
   if (!Number.isFinite(wait) || wait < 0) {
      throw new TypeError('autoHeight settleMs must not be negative');
   }
   if (!Number.isFinite(cap) || cap < 1) {
      throw new TypeError('autoHeight maxReports must be at least 1');
   }
   return '<style>html,body{margin:0;padding:0;overflow:hidden}'
      + '#__wrap{max-height:' + high + 'px;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y}</style>'
      + '<script>(function(){'
      + 'var LOW=' + low + ',HIGH=' + high + ',WAIT=' + wait + ',CAP=' + cap + ';'
      + 'var sent=[],lastAt=0,timer=null,stopped=false;'
      + 'function wrap(){var w=document.getElementById("__wrap");if(w||!document.body)return w;'
      + 'w=document.createElement("div");w.id="__wrap";'
      + 'var nodes=Array.prototype.slice.call(document.body.childNodes);'
      + 'for(var i=0;i<nodes.length;i++){if(nodes[i].id!=="__sc")w.appendChild(nodes[i])}'
      + 'document.body.insertBefore(w,document.body.firstChild);return w}'
      + 'function measure(){var w=wrap(),d=document.documentElement,b=document.body;'
      + 'var h=w?w.scrollHeight:Math.max(d?d.scrollHeight:0,b?b.scrollHeight:0,b?b.offsetHeight:0);'
      + 'return Math.min(HIGH,Math.max(LOW,Math.ceil(h)))}'
      + 'function report(){if(stopped)return;var h=measure(),now=Date.now();'
      + 'if(sent.length&&sent[sent.length-1]===h)return;'
      + 'if(sent.length>=2&&sent[sent.length-2]===h&&now-lastAt<500){stopped=true;return}'
      + 'sent.push(h);lastAt=now;if(sent.length>=CAP)stopped=true;'
      + 'try{window.AndroidBridge.updateSize(h)}catch(e){stopped=true}}'
      + 'function schedule(){if(stopped)return;'
      + 'if(timer!==null)clearTimeout(timer);timer=setTimeout(function(){timer=null;report()},WAIT)}'
      + 'function start(){var w=wrap();report();'
      + 'if(typeof ResizeObserver==="function"&&w){'
      + 'try{new ResizeObserver(schedule).observe(w)}catch(e){}}'
      + 'if(typeof MutationObserver==="function"&&w){'
      + 'try{new MutationObserver(schedule).observe(w,{childList:true,subtree:true})}catch(e){}}'
      + 'addEventListener("load",schedule)}'
      + 'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start();'
      + '})();<' + '/script>';
}

function scrollControls({ target = '#__wrap', step = 140, holdMs = 70, size = 36, side = 'right', inset = 6 } = {}) {
   const px = Number(step);
   const hold = Number(holdMs);
   const box = Number(size);
   const edge = Number(inset);
   if (typeof target !== 'string' || target.trim() === '') {
      throw new TypeError('scrollControls target must be a CSS selector');
   }
   if (!Number.isFinite(px) || px <= 0) {
      throw new TypeError('scrollControls step must be a positive number of pixels');
   }
   if (!Number.isFinite(hold) || hold < 16) {
      throw new TypeError('scrollControls holdMs must be at least 16');
   }
   if (!Number.isFinite(box) || box < 24) {
      throw new TypeError('scrollControls size must be at least 24 pixels');
   }
   if (side !== 'right' && side !== 'left') {
      throw new TypeError('scrollControls side must be "right" or "left"');
   }
   if (!Number.isFinite(edge) || edge < 0) {
      throw new TypeError('scrollControls inset must not be negative');
   }
   return '<style>'
      + '#__sc{position:fixed;' + side + ':' + edge + 'px;bottom:' + edge + 'px;z-index:2147483647;'
      + 'display:none;flex-direction:column;gap:' + Math.round(box / 6) + 'px}'
      + '#__sc button{width:' + box + 'px;height:' + box + 'px;padding:0;border:1px solid rgba(255,255,255,.18);'
      + 'border-radius:' + Math.round(box / 4) + 'px;background:rgba(17,27,33,.82);color:#e9edef;'
      + 'font:' + Math.round(box / 2) + 'px/1 system-ui;touch-action:none;cursor:pointer;'
      + '-webkit-tap-highlight-color:transparent}'
      + '#__sc button:disabled{opacity:.3}'
      + '</style>'
      + '<script>(function(){'
      + 'var STEP=' + px + ',HOLD=' + hold + ',SEL=' + JSON.stringify(target) + ';'
      + 'var box,up,down,timer=null;'
      + 'function pane(){return document.querySelector(SEL)||document.scrollingElement||document.body}'
      + 'function room(){var p=pane();return p?p.scrollHeight-p.clientHeight:0}'
      + 'function sync(){if(!box)return;var p=pane(),r=room();'
      + 'box.style.display=r>4?"flex":"none";if(r<=4)return;'
      + 'up.disabled=p.scrollTop<=0;down.disabled=p.scrollTop>=r-1}'
      + 'function move(by){var p=pane();if(!p)return;p.scrollTop+=by;sync()}'
      + 'function stop(){if(timer!==null){clearInterval(timer);timer=null}}'
      + 'function press(e,by){e.preventDefault();e.stopPropagation();stop();move(by);'
      + 'timer=setInterval(function(){move(by)},HOLD)}'
      + 'function make(label,by){var b=document.createElement("button");b.type="button";'
      + 'b.textContent=label;b.setAttribute("aria-label",by<0?"scroll up":"scroll down");'
      + 'b.addEventListener("touchstart",function(e){press(e,by)},{passive:false});'
      + 'b.addEventListener("touchend",function(e){e.preventDefault();stop()},{passive:false});'
      + 'b.addEventListener("touchcancel",stop);'
      + 'b.addEventListener("mousedown",function(e){press(e,by)});'
      + 'b.addEventListener("mouseup",stop);b.addEventListener("mouseleave",stop);'
      + 'b.addEventListener("click",function(e){e.preventDefault();e.stopPropagation()});'
      + 'return b}'
      + 'function start(){if(box)return;'
      + 'box=document.createElement("div");box.id="__sc";'
      + 'up=make("\\u25b2",-STEP);down=make("\\u25bc",STEP);'
      + 'box.appendChild(up);box.appendChild(down);document.body.appendChild(box);'
      + 'var p=pane();if(p&&p.addEventListener)p.addEventListener("scroll",sync,{passive:true});'
      + 'if(typeof ResizeObserver==="function"){try{var ro=new ResizeObserver(sync);if(p)ro.observe(p);ro.observe(document.body)}catch(e){}}'
      + 'if(typeof MutationObserver==="function"&&p){try{new MutationObserver(sync).observe(p,{childList:true,subtree:true})}catch(e){}}'
      + 'addEventListener("load",sync);setTimeout(sync,160);sync()}'
      + 'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start();'
      + 'window.__scrollControls={by:move,sync:sync};'
      + '})();<' + '/script>';
}

class Toolkit {
   constructor() {}

   /**
    * Sama seperti extractIE() di atas (lihat penjelasan format di sana).
    *
    * @param {string} text - Teks mentah.
    * @param {Object} [options]
    * @param {boolean} [options.extract=true] - false = skip.
    * @param {boolean} [options.hyperlink=true] - Proses [label](url).
    * @param {boolean} [options.citation=true] - Proses [](url).
    * @param {boolean} [options.latex=true] - Proses [expr]<url>.
    * @returns {{ text: string, ie: Object[], inline_entities: Object[] }}
    */
   static extractIE(text, { extract = true, hyperlink = true, citation = true, latex = true } = {}) {
      return extractIE(text, {
         extract,
         hyperlink,
         citation,
         latex
      });
   }
   
   /**
    * Normalisasi URL http/https: hapus #hash dan slash di akhir.
    *
    * @param {string} url - URL mentah.
    * @returns {string} URL ternormalisasi, atau '' kalau bukan http/https / tidak valid.
    */
   static normalizeUrl(url) {
      try {
         const u = new URL(String(url).trim())
         if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
         u.hash = ''
         return u.href.replace(/\/+$/, '')
      } catch {
         return ''
      }
   }

   /**
    * Mengambil hostname tanpa "www.".
    *
    * @param {string} url - URL.
    * @returns {string} Hostname, atau '' kalau tidak valid.
    */
   static hostOf(url) {
      try {
         return new URL(String(url).trim()).hostname.replace(/^www\./i, '')
      } catch {
         return ''
      }
   }

   /**
    * Membuat URL favicon Google S2 dari sebuah URL website.
    *
    * @param {string} url - URL website.
    * @param {number} [size=128] - Ukuran icon (px).
    * @returns {string} URL favicon.
    */
   static faviconOf(url, size = 128) {
      return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(Toolkit.hostOf(url))}&sz=${size}`
   }

   /**
    * Membuat object source dasar dari URL.
    *
    * @param {string} url - URL sumber.
    * @returns {{ url: string, title: string, host: string, favicon: string }}
    */
   static sourceFromUrl(url) {
      const host = Toolkit.hostOf(url)
      return { url, title: host || url, host, favicon: Toolkit.faviconOf(url) }
   }

   /**
    * Ubah source jadi payload source untuk citation.
    *
    * @param {{ url: string, title: string, host: string, favicon: string }} src - Source dari sourceFromUrl().
    * @param {'AI_GENERATED' | 'CATALOG_PRODUCT' | 'FACEBOOK_POST' | 'HEALTH_PROVIDER' | 'IMAGE_GEN' | 'INSTAGRAM_POST' | 'THIRD_PARTY' | 'THREADS_COMMUNITY' | 'THREADS_POST' | 'THREADS_TREND' | 'VM_GENERATED' | 'WEARABLES_ACS_ACTIVITY' | 'WEARABLES_ACS_JOURNAL' | 'WEARABLES_ACS_RECOMMENDATION' | 'WEARABLES_ACS_SPACE' | 'WEARABLES_AUDIO_NOTES' | 'WEB_REFERENCE_IMAGE'} [sourceType='THIRD_PARTY'] - Jenis sumber.
    * @returns {Object}
    */
   static citationSource(src, sourceType = 'THIRD_PARTY') {
      return {
         source_type: sourceType,
         source_display_name: src.host,
         source_subtitle: src.title,
         source_url: src.url,
         favicon: { url: src.favicon, width: 80, height: 80 },
      }
   }

   /**
    * Ubah source jadi payload source untuk layar sumber / search result.
    *
    * @param {{ url: string, title: string, host: string, favicon: string }} src - Source dari sourceFromUrl().
    * @param {'AI_GENERATED' | 'CATALOG_PRODUCT' | 'FACEBOOK_POST' | 'HEALTH_PROVIDER' | 'IMAGE_GEN' | 'INSTAGRAM_POST' | 'THIRD_PARTY' | 'THREADS_COMMUNITY' | 'THREADS_POST' | 'THREADS_TREND' | 'VM_GENERATED' | 'WEARABLES_ACS_ACTIVITY' | 'WEARABLES_ACS_JOURNAL' | 'WEARABLES_ACS_RECOMMENDATION' | 'WEARABLES_ACS_SPACE' | 'WEARABLES_AUDIO_NOTES' | 'WEB_REFERENCE_IMAGE'} [sourceType='THIRD_PARTY'] - Jenis sumber.
    * @returns {Object}
    */
   static screenSource(src, sourceType = 'THIRD_PARTY') {
      return {
         source_type: sourceType,
         source_display_name: src.title,
         source_subtitle: src.host,
         source_url: src.url,
         favicon: { url: src.favicon, width: 80, height: 80 },
      }
   }

   /**
    * Resize gambar ke ukuran pasti, output PNG (pakai sharp).
    *
    * @param {Buffer} buffer - Gambar sumber.
    * @param {number} x - Lebar (px).
    * @param {number} y - Tinggi (px).
    * @param {'cover' | 'contain' | 'fill' | 'inside' | 'outside'} [fit='cover'] - Mode fit sharp.
    * @returns {Promise<Buffer>} Buffer PNG.
    */
   static async resize(buffer, x, y, fit = 'cover') {
      const { default: sharp } = await import('sharp');
      return await sharp(buffer)
         .resize(x, y, {
            fit,
            position: 'center',
            background: {
               r: 0,
               g: 0,
               b: 0,
               alpha: 0
            },
         })
         .png()
         .toBuffer();
   }

   /**
    * Alias static dari waitAllPromises().
    *
    * @param {any} input - Struktur yang isinya bisa Promise.
    * @returns {Promise<any>}
    */
   static async waitAllPromises(input) {
      return await waitAllPromises(input);
   }

   /**
    * Download URL jadi Buffer.
    *
    * @param {string} url - URL http/https.
    * @param {RequestInit} [options={}] - Opsi fetch.
    * @param {Object} [config]
    * @param {boolean} [config.silent=true] - true = jika gagal mengembalikan Buffer kosong, false = throw error.
    * @returns {Promise<Buffer>}
    */
   static async fetchBuffer(url, options = {}, { silent = true } = {}) {
      try {
         let response = await fetch(url, options);
         if (!response.ok) throw Error(`HTTP ${response.status}`);
         return Buffer.from(await response.arrayBuffer());
      } catch (error) {
         if (silent) return Buffer.alloc(0);
         throw error;
      }
   }

   /**
    * Upload media ke CDN newsletter WhatsApp, mengembalikan URL publiknya.
    *
    * @param {Object} _suki - Socket Baileys.
    * @param {Buffer | string} path - Buffer atau path file.
    * @param {'image' | 'video' | 'document'} mediaType - Jenis media.
    * @param {string} mimeType - MIME type (contoh: 'image/jpeg').
    * @returns {Promise<string | null>} URL hasil upload.
    */
   static async toUrl(_suki, path, mediaType, mimeType) {
      if (!path) throw new Error('Url or buffer needed');
      const media = await uploadNewsletter(_suki, path, mediaType, mimeType);
      return media?.url || null;
   }

   /**
    * Ubah URL / base64 / Buffer (atau array-nya) jadi URL WhatsApp, Buffer, atau base64.
    *
    * @param {Object} _suki - Socket Baileys.
    * @param {string | Buffer | Array<string | Buffer>} media - Sumber media.
    * @param {'image' | 'video' | 'document'} [mediaType='image'] - Jenis media.
    * @param {string} [mimeType='image/jpeg'] - MIME type.
    * @param {Object} [options]
    * @param {boolean} [options.resolveUrl=false] - true = URL luar di-download lalu di-upload ulang ke CDN WhatsApp.
    * @param {boolean} [options.resolveWAUrl=false] - true = URL *.whatsapp.net juga di-download dan di-upload ulang.
    * @param {'url' | 'buffer' | 'base64'} [options.result='url'] - Format hasil.
    * @param {boolean} [options.resize=false] - Resize gambar dulu.
    * @param {number} [options.width=300] - Lebar resize (px).
    * @param {number} [options.height=300] - Tinggi resize (px).
    * @returns {Promise<any>} Hasil sesuai options.result, atau undefined kalau media kosong.
    */
   static async resolveMedia(_suki, media, mediaType = 'image', mimeType = 'image/jpeg', { resolveUrl = false, resolveWAUrl = false, result = 'url', resize = false, width = 300, height = 300 } = {}) {
      if (!media) return;
      const isUrl = (str) => /^https?:\/\/.+/i.test(str);
      const isWAUrl = (str) => /^https?:\/\/[^/]*\.whatsapp\.net\//i.test(str);

      if (Array.isArray(media)) {
         return Promise.all(media.map((item) => Toolkit.resolveMedia(_suki, item, mediaType, mimeType, {
            resolveUrl,
            resolveWAUrl,
            result,
            resize,
            width,
            height,
         })));
      }

      const originalIsBuffer = Buffer.isBuffer(media);

      if (typeof media === 'string' && isUrl(media)) {
         if (isWAUrl(media)) {
            if (resolveWAUrl) {
               media = await Toolkit.fetchBuffer(media, {}, {
                  silent: true
               });
            } else if (!resolveUrl) {
               if (result === 'url') return media;
               media = await Toolkit.fetchBuffer(media, {}, {
                  silent: true
               });
            }
         } else {
            if (!resolveUrl) {
               if (result === 'url') return media;
               media = await Toolkit.fetchBuffer(media, {}, {
                  silent: true
               });
            } else {
               media = await Toolkit.fetchBuffer(media, {}, {
                  silent: true
               });
            }
         }
      }

      if (typeof media === 'string' && !isUrl(media)) {
         media = Buffer.from(media, 'base64'); 
      }

      if (!Buffer.isBuffer(media) || !media.length) {
         return;
      }

      if (resize && Buffer.isBuffer(media)) {
         media = await Toolkit.resize(media, width, height);
      }

      if (result === 'buffer') {
         return media;
      }

      if (result === 'base64') {
         return media.toString('base64');
      }

      if (originalIsBuffer) {
         return Toolkit.toUrl(_suki, media, mediaType, mimeType);
      }

      return Toolkit.toUrl(_suki, media, mediaType, mimeType);
   }

   /**
    * Baca durasi MP4 dari atom moov/mvhd.
    *
    * @param {Buffer} buffer - Buffer video MP4.
    * @param {Object} [options]
    * @param {boolean} [options.silent=true] - true = mengembalikan 0 jika gagal, false = throw error.
    * @returns {number} Durasi dalam detik.
    */
   static getMp4Duration(buffer, { silent = true } = {}) {
      try {
         if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
            if (silent) return 0;
            throw new Error('Invalid buffer');
         }

         let offset = 0;

         while (offset < buffer.length - 8) {
            const size = buffer.readUInt32BE(offset);
            if (size < 8 || offset + size > buffer.length) {
               if (silent) return 0;
               throw new Error('Invalid atom size');
            }

            const type = buffer.toString('ascii', offset + 4, offset + 8);

            if (type === 'moov') {
               let moovOffset = offset + 8;
               const moovEnd = offset + size;
               while (moovOffset < moovEnd - 8) {
                  const childSize = buffer.readUInt32BE(moovOffset);
                  if (childSize < 8 || moovOffset + childSize > moovEnd) {
                     if (silent) return 0;
                     throw new Error('Invalid child atom size');
                  }

                  const childType = buffer.toString('ascii', moovOffset + 4, moovOffset + 8);

                  if (childType === 'mvhd') {
                     const version = buffer.readUInt8(moovOffset + 8);
                     if (version === 0) {
                        const timescale = buffer.readUInt32BE(moovOffset + 20);
                        const duration = buffer.readUInt32BE(moovOffset + 24);
                        if (!timescale) {
                           if (silent) return 0;
                           throw new Error('Invalid timescale');
                        }
                        return duration / timescale;
                     }
                     if (version === 1) {
                        const timescale = buffer.readUInt32BE(moovOffset + 32);
                        const duration = Number(buffer.readBigUInt64BE(moovOffset + 36));
                        if (!timescale) {
                           if (silent) return 0;
                           throw new Error('Invalid timescale');
                        }
                        return duration / timescale;
                     }
                  }
                  
                  moovOffset += childSize;
               }
            }

            offset += size;
         }

         if (silent) return 0;
         throw new Error('No mvhd found!');
      } catch (err) {
         if (silent) return 0;
         throw err;
      }
   }

   /**
    * Mengambil satu frame dari video MP4 jadi thumbnail (pakai ffmpeg).
    *
    * @param {Buffer} videoBuffer - Buffer video MP4.
    * @param {Object} [options]
    * @param {number} [options.time] - Detik yang diambil. Default 20% durasi, maksimal 10 detik.
    * @param {'buffer' | 'base64'} [options.result='buffer'] - Format hasil.
    * @param {boolean} [options.resize=true] - Resize thumbnail.
    * @param {number} [options.width=300] - Lebar (px).
    * @param {number} [options.height=300] - Tinggi (px).
    * @param {boolean} [options.silent=true] - true = jika gagal mengembalikan kosong, false = reject.
    * @returns {Promise<Buffer | string>}
    */
   static getMp4Preview(videoBuffer, { time, result = 'buffer', resize = true, width = 300, height = 300, silent = true } = {}) {
      return new Promise((resolve, reject) => {
         const fail = (err) => {
            if (silent) {
               return resolve(result === 'base64' ? '' : Buffer.alloc(0));
            }
            return reject(err);
         };

         try {
            if (!Buffer.isBuffer(videoBuffer) || !videoBuffer.length) return fail(new Error('videoBuffer tidak valid atau kosong'));

            time = time ?? Math.min(Toolkit.getMp4Duration(videoBuffer) * 0.2, 10);

            const proc = spawn('ffmpeg', [
               '-v', 'error', '-i', 'pipe:0',
               '-ss', String(time), '-vframes', '1',
               '-vcodec', 'png', '-f', 'image2pipe', 'pipe:1',
            ]);
            const chunks = [];
            proc.stdout.on('data', (chunk) => chunks.push(chunk));
            proc.on('error', (err) => fail(new Error(`ffmpeg error: ${err.message}`)));
            proc.on('close', async () => {
               try {
                  let output = Buffer.concat(chunks);
                  if (!output.length) {
                     return fail(new Error('Output kosong — cek format atau timestamp video'));
                  }
                  if (resize) {
                     output = await Toolkit.resize(output, width, height);
                  }
                  return resolve(result === 'base64' ? output.toString('base64') : output);
               } catch (err) {
                  return fail(err);
               }
            });
            proc.stdin.on('error', () => {});
            proc.stdin.end(videoBuffer);
         } catch (err) {
            return fail(err);
         }
      });
   }

   /**
    * JSON.stringify yang semua karakter non-ASCII-nya di-escape jadi \uXXXX.
    *
    * @param {any} obj - Value yang akan diserialisasi.
    * @returns {string}
    */
   static stringifyEscaped(obj) {
      return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
   }
}

class BaseBuilder {
   constructor() {
      this._title = '';
      this._subtitle = '';
      this._body = '';
      this._footer = '';
      this._contextInfo = {};
      this._extraPayload = {};
   }

   /**
    * Set teks disclaimer bot (botMetadata.messageDisclaimerText).
    *
    * @param {string} title
    * @returns {this}
    */
   setTitle(title) {
      if (typeof title !== 'string') throw new TypeError('Title must be a string');
      this._title = title;
      return this;
   }

   /**
    * @param {string} subtitle
    * @returns {this}
    */
   setSubtitle(subtitle) {
      if (typeof subtitle !== 'string') throw new TypeError('Subtitle must be a string');
      this._subtitle = subtitle;
      return this;
   }

   /**
    * @param {string} body
    * @returns {this}
    */
   setBody(body) {
      if (typeof body !== 'string') throw new TypeError('Body must be a string');
      this._body = body;
      return this;
   }

   /**
    * Set teks footer, dirender sebagai GenAIMetadataTextPrimitive di akhir pesan.
    *
    * @param {string} footer
    * @returns {this}
    */
   setFooter(footer) {
      if (typeof footer !== 'string') throw new TypeError('Footer must be a string');
      this._footer = footer;
      return this;
   }

   /**
    * Set contextInfo di richResponseMessage (menimpa yang lama).
    *
    * @param {Record<string, any>} obj
    * @returns {this}
    */
   setContextInfo(obj) {
      if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) throw new TypeError('ContextInfo must be a plain object');
      this._contextInfo = obj;
      return this;
   }

   /**
    * Menggabungkan field tambahan ke level atas payload pesan.
    *
    * @param {Record<string, any>} obj
    * @returns {this}
    */
   addPayload(obj) {
      if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) throw new TypeError('Payload must be a plain object');
      Object.assign(this._extraPayload, obj);
      return this;
   }
}

class AIRich extends BaseBuilder {
   #suki;

   /**
    * @param {Object} suki - Socket Baileys yang aktif.
    * @param {Object} [options]
    * @param {boolean} [options.dynamic=true] - true = responseId & botResponseId dibuat baru tiap build().
    * @param {boolean} [options.unsupportedTypeAlert=true] - true = submessage fallback "[ UNSUPPORTED_TYPE - ... ]" dibuat untuk primitive yang punya alert.
    */
   constructor(suki, { dynamic = true, unsupportedTypeAlert = true, signingPrivateKey = null, signingKeyId = 'itsuki-main', store = null } = {}) {
      if (!suki) throw new Error('Socket is required');

      super();
      this.#suki = suki;
      this._signingPrivateKey = null;
      this._signingKeyId = null;
      this._lastSignature = null;
      this._store = store;
      if (signingPrivateKey) this.setSigningKey(signingPrivateKey, signingKeyId);
      this._contextInfo = {};
      this._nodes = [];
      this._idIndex = new Map();
      this._sources = new Map()
      this._citationIndex = 1
      this._embeddedScreens = [];
      this._unsupportedTypeAlert = !!unsupportedTypeAlert;
      this._dynamic = !!dynamic;
      this._responseId = crypto.randomUUID();
      this._botResponseId = crypto.randomUUID();
      this._lastMessageKey = null;
   }

   setSigningKey(privateKey, keyId = 'itsuki-main') {
      if (!privateKey) throw new TypeError('An Ed25519 private key is required');
      if (typeof keyId !== 'string' || !keyId.trim()) throw new TypeError('signing keyId must be a non-empty string');

      const key = privateKey?.type === 'private' ? privateKey : crypto.createPrivateKey(privateKey);
      if (key.asymmetricKeyType !== 'ed25519') {
         throw new TypeError(`Expected an Ed25519 private key, received ${key.asymmetricKeyType || 'unknown'}`);
      }

      this._signingPrivateKey = key;
      this._signingKeyId = keyId;
      this._lastSignature = null;
      return this;
   }

   clearSigningKey() {
      this._signingPrivateKey = null;
      this._signingKeyId = null;
      this._lastSignature = null;
      return this;
   }

   getLastSignature() {
      return this._lastSignature ? structuredClone(this._lastSignature) : null;
   }

   /**
    * Isi builder dari richResponseMessage yang sudah ada (masuk atau keluar).
    *
    * @param {Object} msg - WAMessage atau isi message-nya.
    * @returns {this}
    */
   loadFrom(msg) {
      if (!msg) throw new Error('AI Rich message needed');

      const message = msg.message ?? msg;
      let richResponseMessage = message?.botForwardedMessage?.message?.richResponseMessage;

      if (!richResponseMessage) {
         richResponseMessage = message?.botForwardedMessage?.richResponseMessage;
      }

      if (!richResponseMessage) {
         richResponseMessage = message?.richResponseMessage;
      }

      if (!richResponseMessage) throw new Error('richResponseMessage not found');

      const messageContextInfo = message?.messageContextInfo ?? {};
      const botMetadata = messageContextInfo?.botMetadata ?? {};

      this._title = botMetadata?.messageDisclaimerText ?? '';
      this._contextInfo = structuredClone(richResponseMessage?.contextInfo ?? {});

      const loadedSubmessages = Array.isArray(richResponseMessage?.submessages) ? structuredClone(richResponseMessage.submessages) : [];
      let loadedSections = [];
      this._embeddedScreens = [];
      const unifiedData = richResponseMessage?.unifiedResponse?.data;

      if (unifiedData) {
         try {
            const decoded = Buffer.from(unifiedData, 'base64').toString('utf8');
            const unifiedResponse = JSON.parse(decoded);
            if (unifiedResponse?.response_id) {
               this._responseId = unifiedResponse.response_id;
            }
            if (Array.isArray(unifiedResponse?.sections)) {
               loadedSections = structuredClone(unifiedResponse.sections);
            }
            if (Array.isArray(unifiedResponse?.embedded_screens)) {
               this._embeddedScreens = structuredClone(unifiedResponse.embedded_screens);
            }
         } catch {}
      }

      this._nodes = [];
      this._idIndex = new Map();

      const maxLength = Math.max(loadedSections.length, loadedSubmessages.length);
      for (let i = 0; i < maxLength; i++) {
         this._nodes.push({
            id: null,
            section: loadedSections[i] ?? null,
            submessage: loadedSubmessages[i] ?? null,
         });
      }

      this._extraPayload = {};
      for (const [key, value] of Object.entries(message)) {
         if (key !== 'messageContextInfo' && key !== 'botForwardedMessage' && key !== 'richResponseMessage') {
            this._extraPayload[key] = structuredClone(value);
         }
      }

      return this;
   }

   /**
    * @param {string} id - response_id di unifiedResponse.
    * @returns {this}
    */
   setResponseId(id) {
      if (typeof id !== 'string') throw new TypeError('ID must be a string');
      this._responseId = id;
      return this;
   }

   /**
    * Ganti response_id dengan UUID baru.
    *
    * @returns {this}
    */
   refreshResponseId() {
      this._responseId = crypto.randomUUID();
      return this;
   }

   /**
    * @param {string} id - botResponseId di botMetadata.
    * @returns {this}
    */
   setBotResponseId(id) {
      if (typeof id !== 'string') throw new TypeError('ID must be a string');
      this._botResponseId = id;
      return this;
   }

   /**
    * Ganti botResponseId dengan UUID baru.
    *
    * @returns {this}
    */
   refreshBotResponseId() {
      this._botResponseId = crypto.randomUUID();
      return this;
   }

   /**
    * Membuat submessage fallback teks "[ UNSUPPORTED_TYPE - ... ]".
    *
    * @param {string} type - Nama __typename primitive.
    * @returns {{ messageType: 2, messageText: string } | undefined} undefined kalau unsupportedTypeAlert dimatikan.
    */
   createAlert(type) {
      if (this._unsupportedTypeAlert) {
         return {
            messageType: 2,
            messageText: `[ UNSUPPORTED_TYPE - ${type}]`,
         };
      }

      return undefined;
   }

   /**
    * Menambahkan teks markdown (GenAIMarkdownTextUXPrimitive).
    * Support: [label](url), [](url) citation, [expr|w|h|fontH|pad]<url> latex, [fallback]{VIEWER_NAME}.
    *
    * @param {string} text - Teks markdown.
    * @param {Object} [options]
    * @param {boolean} [options.hyperlink=true] - Proses [label](url).
    * @param {boolean} [options.citation=true] - Proses [](url).
    * @param {boolean} [options.latex=true] - Proses [expr]<url>.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addText(text, { hyperlink = true, citation = true, latex = true, id, replace, insertAt } = {}) {
      if (typeof text !== 'string') throw new TypeError('Text must be a string');
      const { text: extractedText, inline_entities } = extractIE(text, { hyperlink, citation, latex, });

      const section = AIRich.newLayout('Single', {
         text: extractedText,
         ...(inline_entities.length && {
            inline_entities
         }),
         __typename: 'GenAIMarkdownTextUXPrimitive',
      });

      const submessages = [{
         messageType: 2,
         messageText: text,
      }].filter(Boolean);

      return this._addContent(section, submessages, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Menambahkan jarak kosong vertikal (GenAISpacerPrimitive).
    *
    * @param {number} [spacing=1] - Besar jarak, tidak boleh negatif.
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addSpacer(spacing = 1, { id, replace, insertAt } = {}) {
      if (typeof spacing !== 'number' || spacing < 0) throw new TypeError('addSpacer(spacing) requires a non-negative number');

      const section = AIRich.newLayout('Single', {
         spacing, 
         __typename: 'GenAISpacerPrimitive',
      });

      const submessages = {
         messageType: 2,
         messageText: `Spasi ${spacing}`
      }

      return this._addContent(section, submessages, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Menambahkan garis pemisah (GenAIDividerPrimitive).
    *
    * @param {Object} [options]
    * @param {'DOT' | 'HORIZONTAL_LINE'} [options.divider_type] - Gaya pemisah (alias: type). Kosong = gaya bawaan client.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addDivider({ divider_type, type, id, replace, insertAt } = {}) {
      const resolvedType = divider_type ?? type;
      const section = AIRich.newLayout('Single', {
         ...(resolvedType ? { divider_type: resolvedType } : {}),
         __typename: 'GenAIDividerPrimitive',
      });

      const submessages = {
         messageType: 2,
         messageText: '------'
      }

      return this._addContent(section, submessages, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Menambahkan blok rumus LaTeX (GenAILatexUXPrimitive).
    *
    * @param {string} expression - Rumus LaTeX.
    * @param {Object} [options]
    * @param {string | Buffer} [options.image] - Gambar hasil render rumus (URL / Buffer). Tanpa ini rumus tampil sebagai teks.
    * @param {number} [options.width=100] - Lebar gambar.
    * @param {number} [options.height=100] - Tinggi gambar.
    * @param {number} [options.fontHeight=83.333333333333] - Tinggi font.
    * @param {number} [options.padding=15] - Padding.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addLatex(expression, { image, width = 100, height = 100, fontHeight = 83.333333333333, padding = 15, id, replace, insertAt } = {}) {
      if (typeof expression !== 'string' || !expression.trim()) {
         throw new TypeError('addLatex(expression) requires a non-empty LaTeX string');
      }

      const resolvedImg = image ? Toolkit.resolveMedia(this.#suki, image, 'image') : undefined;

      const section = AIRich.newLayout('Single', {
         latex_expression: expression,
         ...(resolvedImg
            ? {
                 latex_image: {
                    url: resolvedImg,
                    width: Number(width),
                    height: Number(height),
                 },
                 font_height: Number(fontHeight),
                 padding: Number(padding),
              }
            : {}),
         __typename: 'GenAILatexUXPrimitive',
      });

      const submessage = {
         messageType: 2,
         messageText: expression,
      };

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Menambahkan pill status progress (GenAIBotProgressStatusPrimitive), bisa sekalian membuat layar langkah-langkahnya.
    *
    * @param {string} title - Teks di pill.
    * @param {Object} [options]
    * @param {string} [options.icon='SEARCH'] - Icon pill.
    * @param {boolean} [options.in_progress=true] - Sedang berjalan atau tidak.
    * @param {boolean} [options.is_in_progress] - Kalau diisi, menimpa in_progress.
    * @param {string[]} [options.meta_search_apps=[]] - Daftar app sumber pencarian.
    * @param {'DETAILS'} [options.target_secondary_screen_id] - Layar yang dibuka saat pill diklik.
    * @param {'STEPS' | 'SOURCES'} [options.target_secondary_screen_tab_id] - Tab yang dibuka saat pill diklik.
    * @param {Array<string | Object>} [options.steps] - Kalau diisi, otomatis panggil addThoughtSteps().
    * @param {string} [options.screenTitle='Thoughts'] - Judul layar langkah.
    * @param {string} [options.tabHeader='Steps'] - Judul tab.
    * @param {'STEPS' | 'SOURCES'} [options.tabId='STEPS'] - ID tab.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addProgressStatus(title, {
      icon = 'SEARCH',
      in_progress = true,
      is_in_progress,
      meta_search_apps = [],
      target_secondary_screen_id,
      target_secondary_screen_tab_id,
      steps,
      screenTitle = 'Thoughts',
      tabHeader = 'Steps',
      tabId = 'STEPS',
      id,
      replace,
      insertAt,
   } = {}) {
      if (typeof title !== 'string' || !title) {
         throw new TypeError('addProgressStatus() requires a non-empty string for title');
      }

      const primitive = {
         title,
         icon,
         is_in_progress: is_in_progress ?? in_progress,
         meta_search_apps: Array.isArray(meta_search_apps) ? meta_search_apps : [],
         __typename: 'GenAIBotProgressStatusPrimitive',
      };

      // Hindari ngirim explicit null biar WA client nggak crash pas render
      if (target_secondary_screen_id != null) primitive.target_secondary_screen_id = target_secondary_screen_id;
      if (target_secondary_screen_tab_id != null) primitive.target_secondary_screen_tab_id = target_secondary_screen_tab_id;

      const section = AIRich.newLayout('Single', primitive);
      const submessage = {
         messageType: 2,
         messageText: title,
      };

      this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });

      if (Array.isArray(steps)) {
         this.addThoughtSteps(screenTitle, tabHeader, steps, {
            tabId,
            screenId: target_secondary_screen_id,
            replace: Boolean(replace),
         });
      }

      return this;
   }

   /**
    * @private
    * Normalisasi 1 sumber di dalam langkah pikiran jadi GenAIStepWebLinkSource.
    *
    * @param {string | [string, string, string?] | Object} src - URL, tuple [favicon, url, title], atau object { url, title, favicon }.
    * @returns {Object}
    */
   _normalizeStepSource(src) {
      if (typeof src === 'string') {
         const host = Toolkit.hostOf(src);
         return {
            __typename: 'GenAIStepWebLinkSource',
            url: src,
            title: host || src,
            favicon_url: Toolkit.faviconOf(src),
         };
      }

      if (Array.isArray(src)) {
         const [favicon, url = '', title] = src;
         const host = Toolkit.hostOf(url);
         return {
            __typename: 'GenAIStepWebLinkSource',
            url,
            title: title || host || url,
            favicon_url: favicon
               ? Toolkit.resolveMedia(this.#suki, favicon, 'image')
               : (url ? Toolkit.faviconOf(url) : ''),
         };
      }

      if (src && typeof src === 'object') {
         const url = src.url ?? src.source_url ?? '';
         const host = Toolkit.hostOf(url);
         const rawFavicon = src.favicon_url ?? src.favicon ?? src.icon;
         return {
            __typename: src.__typename ?? 'GenAIStepWebLinkSource',
            url,
            title: src.title ?? src.source_display_name ?? host ?? url,
            favicon_url: rawFavicon
               ? Toolkit.resolveMedia(this.#suki, rawFavicon, 'image')
               : (url ? Toolkit.faviconOf(url) : ''),
         };
      }

      throw new TypeError('Step source must be a string, array, or object');
   }   

   /**
    * @private
    * Normalisasi 1 gambar di dalam langkah pikiran jadi GenAIImagePrimitive.
    *
    * @param {string | Buffer | Object} artifact - URL, Buffer, atau object.
    * @param {string | Buffer} [artifact.url] - URL gambar (alias: preview_url, full_url, preview_image.url, full_image.url).
    * @param {number} [artifact.width] - Lebar gambar.
    * @param {number} [artifact.height] - Tinggi gambar.
    * @param {string} [artifact.mime_type='image/jpeg'] - MIME type.
    * @param {'FAILED' | 'FETCHED' | 'FETCHING'} [artifact.asset_query_status='FETCHED'] - Status ambil gambar.
    * @param {'DEFAULT' | 'ILLUSTRATION'} [artifact.image_type] - Jenis gambar.
    * @param {string} [artifact.source_type='IMAGE_GEN'] - Jenis sumber gambar (lihat daftar sourceType di addSource).
    * @returns {Object}
    */
   _normalizeStepArtifact(artifact) {
      if (typeof artifact === 'string' || Buffer.isBuffer(artifact)) {
         const resolvedUrl = Toolkit.resolveMedia(this.#suki, artifact, 'image');
         const displayName = typeof artifact === 'string'
            ? (artifact.split('/').pop()?.split('?')[0] || 'image.jpg')
            : 'image.jpg';

         return {
            __typename: 'GenAIImagePrimitive',
            asset_query_status: 'FETCHED',
            preview_image: {
               url: resolvedUrl,
               mime_type: 'image/jpeg',
               width: 800,
               height: 450,
            },
            full_image: {
               url: resolvedUrl,
               mime_type: 'image/jpeg',
               width: 1600,
               height: 900,
            },
            source: {
               source_type: 'IMAGE_GEN',
               source_display_name: displayName,
            },
         };
      }

      if (artifact && typeof artifact === 'object') {
         const rawPreview = artifact.preview_image?.url ?? artifact.preview_url ?? artifact.url ?? artifact.full_image?.url ?? artifact.full_url ?? '';
         const rawFull = artifact.full_image?.url ?? artifact.full_url ?? artifact.url ?? rawPreview;
         const previewUrl = rawPreview ? Toolkit.resolveMedia(this.#suki, rawPreview, 'image') : '';
         const fullUrl = rawFull ? Toolkit.resolveMedia(this.#suki, rawFull, 'image') : previewUrl;
         const defaultMime = artifact.mime_type ?? 'image/jpeg';
         const fallbackName = typeof rawFull === 'string'
            ? (rawFull.split('/').pop()?.split('?')[0] || 'image.jpg')
            : 'image.jpg';

         return {
            __typename: artifact.__typename ?? 'GenAIImagePrimitive',
            asset_query_status: artifact.asset_query_status ?? 'FETCHED',
            ...(artifact.image_type ? { image_type: artifact.image_type } : {}),
            preview_image: {
               url: previewUrl,
               mime_type: artifact.preview_image?.mime_type ?? defaultMime,
               width: artifact.preview_image?.width ?? artifact.preview_width ?? artifact.width ?? 800,
               height: artifact.preview_image?.height ?? artifact.preview_height ?? artifact.height ?? 450,
            },
            full_image: {
               url: fullUrl,
               mime_type: artifact.full_image?.mime_type ?? defaultMime,
               width: artifact.full_image?.width ?? artifact.full_width ?? artifact.width ?? 1600,
               height: artifact.full_image?.height ?? artifact.full_height ?? artifact.height ?? 900,
            },
            source: artifact.source ?? {
               source_type: artifact.source_type ?? 'IMAGE_GEN',
               source_display_name: artifact.source_display_name ?? fallbackName,
            },
         };
      }

      throw new TypeError('Step artifact must be a string, buffer, or object');
   }

   /**
    * @private
    * Normalisasi 1 langkah pikiran jadi GenAIStepThoughtEntry.
    *
    * @param {string | { header?: string, title?: string, body?: string, description?: string, text?: string, sources?: any[], artifacts?: any[], images?: any[] }} step
    * @returns {Object}
    */
   _normalizeStepEntry(step) {
      if (typeof step === 'string') {
         return {
            __typename: 'GenAIStepThoughtEntry',
            header: step,
         };
      }

      if (!step || typeof step !== 'object' || Array.isArray(step)) {
         throw new TypeError('Each step entry must be a string or plain object');
      }

      const entry = {
         __typename: step.__typename ?? 'GenAIStepThoughtEntry',
         header: step.header ?? step.title ?? '',
      };

      const body = step.body ?? step.description ?? step.text;
      if (body !== undefined && body !== null && body !== '') {
         entry.body = String(body);
      }

      if (Array.isArray(step.sources) && step.sources.length > 0) {
         entry.sources = step.sources.map((src) => this._normalizeStepSource(src));
      }

      const rawArtifacts = step.artifacts ?? step.images;
      if (Array.isArray(rawArtifacts) && rawArtifacts.length > 0) {
         entry.artifacts = rawArtifacts.map((art) => this._normalizeStepArtifact(art));
      }

      return entry;
   }

   /**
    * Daftarin layar langkah pikiran (FOAUnifiedResponseEmbeddedScreen). Dipasangkan dengan pill dari addThinkingStatus() / addProgressStatus().
    * Bisa dipanggil juga dengan (steps, options) atau (options).
    *
    * @param {string} [title='Thoughts'] - Judul layar.
    * @param {string} [tabHeader='Steps'] - Judul tab.
    * @param {Array<string | Object>} [steps=[]] - Daftar langkah. String = header saja, object = { header, body, sources, artifacts }.
    * @param {Object} [options]
    * @param {'STEPS' | 'SOURCES'} [options.tabId='STEPS'] - ID tab.
    * @param {'DETAILS'} [options.screenId] - ID layar sekunder.
    * @param {boolean} [options.replace=false] - true = timpa layar dengan screenId yang sama.
    * @returns {this}
    */
   addThoughtSteps(title = 'Thoughts', tabHeader = 'Steps', steps = [], options = {}) {
      if (Array.isArray(title)) {
         options = tabHeader && typeof tabHeader === 'object' ? tabHeader : {};
         steps = title;
         title = options.title ?? 'Thoughts';
         tabHeader = options.tabHeader ?? 'Steps';
      } else if (title && typeof title === 'object') {
         options = title;
         steps = options.steps ?? [];
         title = options.title ?? 'Thoughts';
         tabHeader = options.tabHeader ?? 'Steps';
      } else if (Array.isArray(tabHeader)) {
         options = steps && typeof steps === 'object' ? steps : {};
         steps = tabHeader;
         tabHeader = options.tabHeader ?? 'Steps';
      }

      if (!Array.isArray(steps)) throw new TypeError('Steps must be an array');

      const {
         tabId = 'STEPS',
         screenId,
         replace = false,
      } = options;

      const screenContent = {
         ...(screenId != null ? { secondary_screen_id: screenId } : {}),
         __typename: 'FOAUnifiedResponseEmbeddedScreen',
         title,
         content: [{
            __typename: 'FOAEmbeddedScreenContentTabbed',
            tabs: [{
               __typename: 'FOAUnifiedResponseTab',
               id: tabId,
               tab_header: tabHeader,
               sections: [],
               step_entries: steps.map((step) => this._normalizeStepEntry(step)),
            }],
         }],
      };

      if (replace) {
         this._embeddedScreens = this._embeddedScreens.filter((s) =>
            screenId != null
               ? s.secondary_screen_id !== screenId
               : s.__typename !== 'FOAUnifiedResponseEmbeddedScreen'
         );
      }

      this._embeddedScreens.push(screenContent);
      return this;
   }
   
   /**
    * Tambah header "Thinking" yang bisa dibuka (GenAIBotThinkingStatusPrimitive).
    * Biar bisa dibuka di WhatsApp, isi target_secondary_screen_id: 'DETAILS', target_secondary_screen_tab_id: 'STEPS', dan section_type: 'REASONING' (lalu pasangkan dengan addThoughtSteps()).
    *
    * @param {string} title - Teks status (contoh: "Thinking..." atau "Thought for 5s").
    * @param {Object} [options]
    * @param {'META_SEARCH' | 'THINKING' | 'WEB_SEARCH'} [options.icon='THINKING'] - Icon status.
    * @param {boolean} [options.in_progress=true] - Sedang berjalan atau tidak.
    * @param {number} [options.thought_duration_sec] - Lama berpikir (detik).
    * @param {string[]} [options.meta_search_apps=[]] - Daftar app sumber pencarian.
    * @param {'DETAILS'} [options.target_secondary_screen_id] - Layar yang dibuka saat diklik.
    * @param {'STEPS' | 'SOURCES'} [options.target_secondary_screen_tab_id] - Tab yang dibuka saat diklik.
    * @param {'REASONING' | 'RESPONDING'} [options.section_type] - Jenis section (REASONING = bagian berpikir).
    * @param {boolean} [options.textFallback=true] - true = tambah teks FOATextPrimitive tepat setelah status.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addThinkingStatus(title, { icon = 'THINKING', in_progress = true, thought_duration_sec, meta_search_apps = [], target_secondary_screen_id, target_secondary_screen_tab_id, section_type, textFallback = true, id, replace, insertAt } = {}) {
      if (typeof title !== 'string' || !title) {
         throw new TypeError('addThinkingStatus() requires a non-empty string for title');
      }

      const primitive = {
         title,
         icon,
         is_in_progress: in_progress,
         meta_search_apps: Array.isArray(meta_search_apps) ? meta_search_apps : [],
         ...(thought_duration_sec != null ? { thought_duration_sec: Number(thought_duration_sec) } : {}),
         __typename: 'GenAIBotThinkingStatusPrimitive',
      };

      if (target_secondary_screen_id != null) primitive.target_secondary_screen_id = target_secondary_screen_id;
      if (target_secondary_screen_tab_id != null) primitive.target_secondary_screen_tab_id = target_secondary_screen_tab_id;

      const section = AIRich.newLayout('Single', primitive, {
         ...(section_type ? { section_type } : {}),
      });
      const submessage = {
         messageType: 2,
         messageText: title
      };

      // Pakai trik temporary ID buat nyelipin textFallback persis setelah status
      const mainId = id ?? crypto.randomUUID();

      this._addContent(section, submessage, {
         id: mainId,
         replace,
         insertAt,
      });

      if (textFallback) {
         const fallbackSection = AIRich.newLayout('Single', { 
            text: title, 
            __typename: 'FOATextPrimitive' 
         });
         
         this._addContent(fallbackSection, undefined, {
            insertAt: mainId,
         });
      }

      if (id === undefined) {
         const node = this._idIndex.get(mainId);
         if (node) {
            this._unregisterId(node);
            node.id = null;
         }
      }

      return this;
   }
   
   /**
    * @private
    * Siapkan payload HTML dengan opsi androidBridge / autoHeight, lockHeight, scrollControls, dan validasi checkHtmlApp.
    */
   _prepareHtmlPayload(html, { height, androidBridge, autoHeight: auto, scrollButtons, guard = 'warn' } = {}) {
      if (typeof html !== 'string') throw new TypeError('HTML must be a string');
      const bridge = androidBridge ?? auto;
      if (bridge && height !== undefined) {
         throw new TypeError('addHtml takes either height or androidBridge, not both');
      }

      let finalHtml = html;
      if (bridge) {
         finalHtml = autoHeight(bridge === true ? undefined : bridge) + finalHtml;
      } else if (height !== undefined) {
         finalHtml = lockHeight(height) + finalHtml;
      }

      if (scrollButtons) {
         finalHtml += scrollControls(scrollButtons === true ? undefined : scrollButtons);
      }

      if (guard !== false) {
         const report = checkHtmlApp(finalHtml, { height });
         if (!report.ok && guard === true) {
            throw new ContentValidationError('HTML app gagal validasi WebView:\n  ' + report.problems.join('\n  '), {
               problems: report.problems,
               warnings: report.warnings,
            });
         }
         if (guard === 'warn') {
            const logger = this.#suki?.logger ?? this.#suki?.ev?.logger;
            if (logger?.warn) {
               for (const problem of report.problems) logger.warn('html app: ' + problem);
               for (const warning of report.warnings) logger.warn('html app: ' + warning);
            }
         }
      }

      return finalHtml;
   }

   /**
    * Tambah kartu HTML (GenAIaeacdsnwHtmlPrimitive).
    *
    * @param {string} html - String HTML.
    * @param {Object} [options]
    * @param {string[]} [options.trustedSources=[]] - Domain yang diizinkan.
    * @param {string} [options.url] - URL sumber HTML (opsional).
    * @param {'CLIENT_PROVIDED' | 'INLINE'} [options.asset_delivery] - Mode pengiriman aset HTML (alias: assetDelivery).
    * @param {number} [options.height] - Kunci tinggi card (px) dan bungkus ke #__wrap scrollable.
    * @param {boolean | { min?: number, max?: number, settleMs?: number, maxReports?: number }} [options.androidBridge] - Auto-resize tinggi via window.AndroidBridge.updateSize(h) (alias: autoHeight).
    * @param {boolean | { target?: string, step?: number, holdMs?: number, size?: number, side?: 'right' | 'left', inset?: number }} [options.scrollButtons] - Tambah tombol navigasi scroll ▲/▼.
    * @param {boolean | 'warn'} [options.guard='warn'] - Validasi HTML WebView (true = throw jika error, 'warn' = log warning, false = skip).
    * @param {string} [options.label=''] - Teks submessage fallback (messageType 2).
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addHtml(html, { trustedSources = [], url, asset_delivery, assetDelivery, height, androidBridge, autoHeight: auto, scrollButtons, guard = 'warn', label = '', id, replace, insertAt } = {}) {
      if (typeof html !== 'string') throw new TypeError('HTML must be a string');
      if (!Array.isArray(trustedSources) || !trustedSources.every((v) => typeof v === 'string')) throw new TypeError('trustedSources must be an array of strings');

      const payload = this._prepareHtmlPayload(html, { height, androidBridge, autoHeight: auto, scrollButtons, guard });
      const resolvedAssetDelivery = asset_delivery ?? assetDelivery;
      const section = AIRich.newLayout('Single', {
         __typename: 'GenAIaeacdsnwHtmlPrimitive',
         payload,
         ...(url !== undefined ? { url: String(url) } : {}),
         ...(resolvedAssetDelivery ? { asset_delivery: resolvedAssetDelivery } : {}),
         trusted_sources: trustedSources
      });
      
      const submessage = {
         messageType: 2,
         messageText: String(label)
      };
      
      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt
      });
   }

   /**
    * Menambahkan teks polos (FOATextPrimitive).
    *
    * @param {string} text
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addFOAText(text, { id, replace, insertAt } = {}) {
      if (typeof text !== 'string') throw new TypeError('Text must be a string');

      const section = AIRich.newLayout('Single', {
         text,
         __typename: 'FOATextPrimitive',
      });

      const submessages = [{
         messageType: 2,
         messageText: text,
      }];

      return this._addContent(section, submessages, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah primitive Meta Bloks (FOABloksPrimitive).
    *
    * @param {Object} data
    * @param {string} data.type - Tipe Bloks (wajib).
    * @param {string} [data.data='{}'] - Payload JSON string.
    * @param {string} [data.uuid=''] - UUID.
    * @param {string} [data.versioning_id=''] - Versioning ID.
    * @param {any} [data.initial_response] - Respon awal.
    * @param {boolean} [data.textFallback=true] - false = jangan tambah teks fallback "Bloks: type".
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addBloks(data = {}, { id, replace, insertAt } = {}) {
      if (typeof data !== 'object' || data === null) throw new TypeError('Data must be an object');
      if (!data.type) throw new TypeError('addBloks() requires a "type"');

      const primitive = {
         type: data.type,
         data: data.data ?? '{}',
         uuid: data.uuid ?? '',
         versioning_id: data.versioning_id ?? '',
         __typename: 'FOABloksPrimitive',
      };

      if (data.initial_response != null) {
         primitive.initial_response = data.initial_response;
      }

      const section = AIRich.newLayout('Single', primitive);
      const submessage = {
         messageType: 2,
         messageText: 'Bloks',
      };
      
      const mainId = id ?? crypto.randomUUID();
      
      this._addContent(section, submessage, {
         id: mainId,
         replace,
         insertAt,
      });

      if (data.textFallback !== false) {
         const fallbackSection = AIRich.newLayout('Single', { 
            text: `Bloks: ${data.type}`, 
            __typename: 'FOATextPrimitive' 
         });
         
         this._addContent(fallbackSection, undefined, {
            insertAt: mainId,
         });
      }
      
      if (id === undefined) {
         const node = this._idIndex.get(mainId);
         if (node) {
            this._unregisterId(node);
            node.id = null;
         }
      }

      return this;
   }
   
   /**
    * Daftarin layar bottom sheet (FOAIDNixelButtonSheets) dengan tab.
    *
    * @param {string} title - Judul sheet.
    * @param {Array<{ id?: string, header?: string, step_entries?: any[], sections?: Object[], html?: string, url?: string, trustedSources?: string[] }>} [tabs=[]] - Daftar tab. Jika sections kosong, otomatis dibuat dari html.
    * @returns {this}
    */
   addBottomSheet(title, tabs = []) {
      if (typeof title !== 'string') throw new TypeError('Title must be a string');
      if (!Array.isArray(tabs)) throw new TypeError('Tabs must be an array');

      const screenContent = {
         title,
         content: [{
            __typename: 'FOAIDNixelButtonSheets', 
            tabs: tabs.map((tab, index) => ({
               id: tab.id ?? `tab_${index}`,
               tab_header: tab.header ?? `Tab ${index + 1}`,
               step_entries: tab.step_entries ?? [],
               sections: tab.sections ?? [{
                  __typename: 'GenAIUnifiedResponseSection',
                  view_model: {
                     __typename: 'GenAISingleLayoutViewModel',
                     primitive: {
                        __typename: 'GenAIaeacdsnwHtmlPrimitive',
                        payload: tab.html !== undefined
                           ? this._prepareHtmlPayload(tab.html, {
                                height: tab.height,
                                androidBridge: tab.androidBridge,
                                autoHeight: tab.autoHeight,
                                scrollButtons: tab.scrollButtons,
                                guard: tab.guard ?? 'warn',
                             })
                           : '',
                        url: tab.url ?? 'https://google.com',
                        trusted_sources: tab.trustedSources ?? ['google.com'],
                     },
                  },
               }],
            })),
         }],
      };

      this._embeddedScreens.push(screenContent);
      return this;
   }
   
   /**
    * Tambah kartu tugas terjadwal (GenAITaskPrimitive).
    *
    * @param {Object | Object[]} data - Satu atau beberapa task.
    * @param {string} data.title - Judul task (wajib).
    * @param {string} [data.subtitle=''] - Subjudul.
    * @param {string} [data.status='scheduled'] - Status task.
    * @param {string} [data.prompt_to_run=''] - Prompt yang dijalankan (alias: promptToRun, prompt).
    * @param {string} [data.reminder_type='recurring'] - Jenis pengingat (alias: reminderType).
    * @param {string | null} [data.recurrence_frequency='DAILY'] - Frekuensi ulang, null = tidak dikirim.
    * @param {number | null} [data.recurrence_interval=1] - Interval ulang, null = tidak dikirim.
    * @param {Date | string} [data.start_at] - Mulai (default sekarang).
    * @param {string} [data.timezone='Asia/Jakarta'] - Zona waktu.
    * @param {number} [data.version=0] - Versi.
    * @param {string} [data.task_id] - ID task (default UUID baru).
    * @param {Object} [options]
    * @param {'Single' | 'HScroll' | 'VStack' | 'Grid' | 'ActionRow'} [options.layout='VStack'] - Layout kartu.
    * @param {boolean} [options.alert=false] - true = tambah submessage UNSUPPORTED_TYPE.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addTask(data = {}, { layout = 'VStack', alert = false, id, replace, insertAt, ...options } = {}) {
      if (!((data && typeof data === 'object' && !Array.isArray(data)) || (Array.isArray(data) && data.length > 0 && data.every((item) => item && typeof item === 'object' && !Array.isArray(item))))) {
         throw new TypeError('addTask() requires a task object or a non-empty array of task objects');
      }

      const items = Array.isArray(data) ? data : [data];

      const tasks = items.map((item) => {
         if (!item?.title) {
            throw new TypeError('addTask() requires each task to have a "title"');
         }

         const reminderType = item.reminder_type ?? item.reminderType ?? 'recurring';
         const rawStartAt = item.start_at ?? item.startAt;
         const startAt = rawStartAt instanceof Date
            ? rawStartAt.toISOString()
            : (rawStartAt ?? new Date().toISOString());

         const recurrenceFreq = item.recurrence_frequency ?? item.recurrenceFrequency;
         const recurrenceInt = item.recurrence_interval ?? item.recurrenceInterval;

         return {
            __typename: 'GenAITaskPrimitive',
            task_id: item.task_id ?? item.taskId ?? crypto.randomUUID(),
            title: String(item.title),
            subtitle: item.subtitle ?? '',
            status: item.status ?? 'scheduled',
            prompt_to_run: item.prompt_to_run ?? item.promptToRun ?? item.prompt ?? '',
            reminder_type: reminderType,
            ...(recurrenceFreq !== null ? { recurrence_frequency: recurrenceFreq ?? 'DAILY' } : {}),
            ...(recurrenceInt !== null ? { recurrence_interval: Number(recurrenceInt ?? 1) } : {}),
            start_at: startAt,
            timezone: item.timezone ?? 'Asia/Jakarta',
            version: Number(item.version ?? 0),
         };
      });

      const section = AIRich.newLayout(
         layout,
         layout === 'Single' && tasks.length === 1 ? tasks[0] : tasks,
         { __typename: 'GenAIUnifiedResponseSection', ...options }
      );

      const submessage = alert ? this.createAlert('GenAITaskPrimitive') : undefined;

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Menambahkan blok kode dengan syntax highlight (GenAICodeUXPrimitive).
    *
    * @param {'javascript' | 'typescript' | 'python' | 'java' | 'golang' | 'c' | 'cpp' | 'php' | 'rust' | 'html' | 'css' | 'bash' | 'markdown' | 'text'} language - Bahasa. Selain itu tetap diterima tapi tanpa highlight keyword. 'txt' / 'text' / 'plaintext' = tanpa highlight.
    * @param {string} code - Kode sumber.
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addCode(language, code, { id, replace, insertAt } = {}) {
      if (typeof language !== 'string' || typeof code !== 'string') throw new TypeError('Language and code must be a string');
      const meta = AIRich.tokenizer(code, language);

      const section = AIRich.newLayout('Single', {
         language,
         code_blocks: meta.unified_codeBlock,
         __typename: 'GenAICodeUXPrimitive',
      });

      const submessages = [{
         messageType: 5,
         codeMetadata: {
            codeLanguage: language,
            codeBlocks: meta.codeBlock,
         },
      }];

      return this._addContent(section, submessages, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah tabel (GenATableUXPrimitive). Baris pertama = header.
    *
    * @param {string[][]} table - Array 2 dimensi berisi string.
    * @param {Object} [options]
    * @param {boolean} [options.hyperlink=true] - Proses [label](url) di tiap sel.
    * @param {boolean} [options.citation=true] - Proses [](url) di tiap sel.
    * @param {boolean} [options.latex=true] - Proses [expr]<url> di tiap sel.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addTable(table, { hyperlink = true, citation = true, latex = true, id, replace, insertAt } = {}) {
      if (!Array.isArray(table)) throw new TypeError('Table must be an array');
      const meta = AIRich.toTableMetadata(table, { hyperlink, citation, latex });

      const section = AIRich.newLayout('Single', {
         rows: meta.unified_rows,
         __typename: 'GenATableUXPrimitive',
      });

      const submessages = [{
         messageType: 4,
         tableMetadata: {
            title: meta.title,
            rows: meta.rows,
         },
      }, ];

      return this._addContent(section, submessages, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah kartu sumber (GenAISearchResultPrimitive).
    *
    * @param {string[] | Array<[string, string, string?, string?]> | Array<{ icon?: string, favicon?: string, url: string, title?: string, subtitle?: string, source_type?: string }>} [sources=[]] - Bisa tuple [icon, url, title, subtitle] atau object. source_type per item menimpa options.sourceType.
    * @param {Object} [options]
    * @param {'AI_GENERATED' | 'CATALOG_PRODUCT' | 'FACEBOOK_POST' | 'HEALTH_PROVIDER' | 'IMAGE_GEN' | 'INSTAGRAM_POST' | 'THIRD_PARTY' | 'THREADS_COMMUNITY' | 'THREADS_POST' | 'THREADS_TREND' | 'VM_GENERATED' | 'WEARABLES_ACS_ACTIVITY' | 'WEARABLES_ACS_JOURNAL' | 'WEARABLES_ACS_RECOMMENDATION' | 'WEARABLES_ACS_SPACE' | 'WEARABLES_AUDIO_NOTES' | 'WEB_REFERENCE_IMAGE'} [options.sourceType='THIRD_PARTY'] - Jenis sumber bawaan.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addSource(sources = [], { sourceType = 'THIRD_PARTY', id, replace, insertAt } = {}) {
      if (!Array.isArray(sources)) throw new TypeError('Sources must be an array of strings, arrays, or objects');

      const isStringArray = sources.every((item) => typeof item === 'string');
      const isArrayFormat = sources.every((item) => Array.isArray(item) && item.every((value) => typeof value === 'string'));
      const isObjectFormat = sources.every((item) => item && typeof item === 'object' && !Array.isArray(item));
      if (!isStringArray && !isArrayFormat && !isObjectFormat) throw new TypeError('Sources must be a string array, array of string arrays, or array of objects');

      if (isStringArray) {
         sources = [sources];
      }

      const normalizedSources = sources.map((source) => {
         if (Array.isArray(source)) {
            const [icon, url, title, subtitle] = source;
            return {
               icon,
               url,
               title,
               subtitle,
               source_type: sourceType,
            };
         }
         return {
            icon: source.favicon ?? source.icon ?? '',
            url: source.url ?? '',
            title: source.title ?? '',
            subtitle: source.subtitle ?? '',
            source_type: source.source_type ?? sourceType,
         };
      });

      const source = normalizedSources.map(({ icon, url, title, subtitle, source_type }) => ({
         source_type,
         source_display_name: title,
         source_subtitle: subtitle,
         source_url: url,
         favicon: {
            url: Toolkit.resolveMedia(this.#suki, icon, 'image'),
            mime_type: 'image/jpeg',
            width: 16,
            height: 16,
         },
      }));

      const submessage = this.createAlert('GenAISearchResultPrimitive');

      const section = AIRich.newLayout('Single', {
         sources: source,
         __typename: 'GenAISearchResultPrimitive',
      });

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Daftarin sumber ke registry internal (dipakai addSearchSources). URL duplikat diabaikan.
    *
    * @param {Array<[string, string, string?] | { url: string, title?: string, favicon?: string, icon?: string, source_type?: string }>} [sources=[]] - Tuple [favicon, url, title] atau object. source_type default 'THIRD_PARTY'.
    * @returns {this}
    */
   registerSources(sources = []) {
      if (!Array.isArray(sources)) throw new TypeError('Sources must be an array')

      for (const item of sources) {
         const src = Array.isArray(item) ? { favicon: item[0], url: item[1], title: item[2] } : item
         const url = Toolkit.normalizeUrl(src?.url)
         if (!url || this._sources.has(url)) continue

         const host = Toolkit.hostOf(url)
         const icon = src.favicon ?? src.icon
         this._sources.set(url, {
            url,
            title: String(src.title || host),
            host,
            favicon: typeof icon === 'string' && /^https?:\/\//i.test(icon) ? icon : Toolkit.faviconOf(url),
            source_type: src.source_type ?? 'THIRD_PARTY',
         })
      }
      return this
   }

   /**
    * Bikin layar sekunder tab "Sources" dari sumber yang sudah didaftarin (GenAISearchResultV2Primitive).
    *
    * @param {Array<any>} [sources] - Sumber tambahan yang didaftarin dulu (opsional).
    * @param {Object} [options]
    * @param {number} [options.screenId] - ID layar. Default otomatis (max + 1).
    * @param {string} [options.tabHeader='Sources'] - Judul tab.
    * @param {'STEPS' | 'SOURCES'} [options.tabId='SOURCES'] - ID tab.
    * @param {'BING' | 'BRAVE' | 'GOOGLE' | 'HELP_CENTER' | 'IN_HOUSE' | 'KSS' | 'MASE'} [options.searchEngine='MASE'] - Search engine.
    * @param {'AI_GENERATED' | 'CATALOG_PRODUCT' | 'FACEBOOK_POST' | 'HEALTH_PROVIDER' | 'IMAGE_GEN' | 'INSTAGRAM_POST' | 'THIRD_PARTY' | 'THREADS_COMMUNITY' | 'THREADS_POST' | 'THREADS_TREND' | 'VM_GENERATED' | 'WEARABLES_ACS_ACTIVITY' | 'WEARABLES_ACS_JOURNAL' | 'WEARABLES_ACS_RECOMMENDATION' | 'WEARABLES_ACS_SPACE' | 'WEARABLES_AUDIO_NOTES' | 'WEB_REFERENCE_IMAGE'} [options.sourceType='THIRD_PARTY'] - Jenis sumber bawaan (source_type per sumber menimpa ini).
    * @param {number} [options.max] - Batas jumlah sumber.
    * @returns {this}
    */
   addSearchSources(sources, { screenId, tabHeader = 'Sources', tabId = 'SOURCES', searchEngine = 'MASE', sourceType = 'THIRD_PARTY', max } = {}) {
      if (sources !== undefined) this.registerSources(sources)

      let list = [...this._sources.values()]
      if (max) list = list.slice(0, max)
      if (!list.length) return this

      const used = this._embeddedScreens.map((s) => s.secondary_screen_id).filter(Number.isInteger)
      const secondary_screen_id = screenId ?? (used.length ? Math.max(...used) + 1 : 1)
      this._embeddedScreens = this._embeddedScreens.filter((s) => s.secondary_screen_id !== secondary_screen_id)

      this._embeddedScreens.push({
         secondary_screen_id,
         content: [{
            __typename: 'FOAEmbeddedScreenContentTabbed',
            tabs: [{
               sections: [AIRich.newLayout('Single', {
                  __typename: 'GenAISearchResultV2Primitive',
                  sources: list.map((s) => Toolkit.screenSource(s, s.source_type ?? sourceType)),
                  search_engine: searchEngine,
               })],
               tab_header: tabHeader,
               id: tabId,
            }],
         }],
      })
      return this
   }
   
   /**
    * Tambah kartu hasil pencarian langsung di pesan (GenAISearchResultV2Primitive).
    *
    * @param {string | { url: string, title?: string, host?: string, favicon?: string, icon?: string, source_type?: string } | Array<string | Object>} [sources=[]] - URL atau object sumber. source_type per item menimpa options.sourceType.
    * @param {Object} [options]
    * @param {'BING' | 'BRAVE' | 'GOOGLE' | 'HELP_CENTER' | 'IN_HOUSE' | 'KSS' | 'MASE'} [options.searchEngine='MASE'] - Search engine.
    * @param {'AI_GENERATED' | 'CATALOG_PRODUCT' | 'FACEBOOK_POST' | 'HEALTH_PROVIDER' | 'IMAGE_GEN' | 'INSTAGRAM_POST' | 'THIRD_PARTY' | 'THREADS_COMMUNITY' | 'THREADS_POST' | 'THREADS_TREND' | 'VM_GENERATED' | 'WEARABLES_ACS_ACTIVITY' | 'WEARABLES_ACS_JOURNAL' | 'WEARABLES_ACS_RECOMMENDATION' | 'WEARABLES_ACS_SPACE' | 'WEARABLES_AUDIO_NOTES' | 'WEB_REFERENCE_IMAGE'} [options.sourceType='THIRD_PARTY'] - Jenis sumber bawaan.
    * @param {boolean} [options.alert=false] - true = tambah submessage UNSUPPORTED_TYPE.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addSearchResultV2(sources = [], { searchEngine = 'MASE', sourceType = 'THIRD_PARTY', alert = false, id, replace, insertAt } = {}) {
      const items = Array.isArray(sources) ? sources : [sources];
      if (!items.length) throw new TypeError('addSearchResultV2() requires at least one source');

      const list = items.map((src) => {
         if (typeof src === 'string') return Toolkit.screenSource(Toolkit.sourceFromUrl(src), sourceType);
         const base = Toolkit.sourceFromUrl(src.url ?? '');
         return Toolkit.screenSource({
            url: src.url ?? '',
            title: src.title ?? base.title,
            host: src.host ?? base.host,
            favicon: src.favicon ?? src.icon ?? base.favicon,
         }, src.source_type ?? sourceType);
      });

      const section = AIRich.newLayout('Single', {
         sources: list,
         search_engine: searchEngine,
         __typename: 'GenAISearchResultV2Primitive',
      });

      const submessage = alert ? this.createAlert('GenAISearchResultV2Primitive') : undefined;

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Jumlah citation yang sudah terdaftar.
    *
    * @returns {number}
    */
   get citationCount() {
      return this._citationIndex - 1
   }

   /**
    * @private
    * Ambil (atau daftarin otomatis) source dari URL.
    *
    * @param {string} url
    * @returns {{ url: string, title: string, host: string, favicon: string }}
    */
   _resolveSource(url) {
      const key = Toolkit.normalizeUrl(url)
      if (!key) return Toolkit.sourceFromUrl(url)
      if (!this._sources.has(key)) this.registerSources([{ url: key }])
      return this._sources.get(key)
   }

   /**
    * Tambah carousel reels (GenAIReelPrimitive).
    *
    * @param {Object | Object[]} [reelsItems=[]] - Satu atau beberapa reel.
    * @param {string} reelsItems.videoUrl - URL video (alias: url).
    * @param {string} [reelsItems.thumbnailUrl] - Thumbnail (alias: thumbnail).
    * @param {string} [reelsItems.username] - Nama creator.
    * @param {string} [reelsItems.profileIconUrl] - Foto profil (alias: profile_url, profile).
    * @param {string} [reelsItems.reels_title] - Judul reel (alias: title).
    * @param {number} [reelsItems.likes_count=0] - Jumlah like (alias: like).
    * @param {number} [reelsItems.shares_count=0] - Jumlah share (alias: share).
    * @param {number} [reelsItems.view_count=0] - Jumlah view (alias: view).
    * @param {string} [reelsItems.reel_source='IG'] - Asal reel (alias: source).
    * @param {boolean} [reelsItems.is_verified=false] - Centang verified (alias: verified).
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addReels(reelsItems = [], { id, replace, insertAt } = {}) {
      if (!((reelsItems && typeof reelsItems === 'object' && !Array.isArray(reelsItems)) || (Array.isArray(reelsItems) && reelsItems.every((item) => item && typeof item === 'object' && !Array.isArray(item))))) throw new TypeError('Reels items must be an object or an array of objects');
      const items = Array.isArray(reelsItems) ? reelsItems : [reelsItems];

      const reels = items.map((item) => ({
         ...item,
         _avatar: Toolkit.resolveMedia(this.#suki, item.profileIconUrl ?? item.profile_url ?? item.profile ?? '', 'image'),
         _thumbnail: Toolkit.resolveMedia(this.#suki, item.thumbnailUrl ?? item.thumbnail ?? '', 'image'),
      }));

      const section = AIRich.newLayout('HScroll', reels.map((item) => ({
         reels_url: item.videoUrl ?? item.url ?? '',
         thumbnail_url: item._thumbnail,
         creator: item.username ?? item.title ?? '',
         avatar_url: item._avatar,
         reels_title: item.reels_title ?? item.title ?? '',
         likes_count: item.likes_count ?? item.like ?? 0,
         shares_count: item.shares_count ?? item.share ?? 0,
         view_count: item.view_count ?? item.view ?? 0,
         reel_source: item.reel_source ?? item.source ?? 'IG',
         is_verified: !!(item.is_verified || item.verified),
         __typename: 'GenAIReelPrimitive',
      })));

      const submessages = [{
         messageType: 9,
         contentItemsMetadata: {
            contentType: 1,
            itemsMetadata: reels.map((item) => ({
               reelItem: {
                  title: item.username ?? '',
                  profileIconUrl: item._avatar,
                  thumbnailUrl: item._thumbnail,
                  videoUrl: item.videoUrl ?? item.url ?? '',
               },
            })),
         },
      }];

      return this._addContent(section, submessages, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah kartu link file (GenAIFileLinkPrimitive).
    *
    * @param {string} url - URL file.
    * @param {Object} [options]
    * @param {string} [options.title=''] - Judul.
    * @param {string} [options.fileExtension='html'] - Ekstensi file (contoh: 'pdf', 'html').
    * @param {number} [options.fileLength=0] - Ukuran file (byte).
    * @param {number} [options.pageCount] - Jumlah halaman.
    * @param {string | Buffer | Object} [options.previewImage] - Gambar preview.
    * @param {boolean} [options.alert=false] - true = pakai submessage UNSUPPORTED_TYPE, false = pakai judul sebagai teks fallback.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addFileLink(url, { title = '', fileExtension = 'html', fileLength = 0, pageCount, previewImage, alert = false, id, replace, insertAt } = {}) {
      if (typeof url !== 'string' || !url.trim()) {
         throw new TypeError('addFileLink(url) requires a non-empty url string');
      }

      const primitive = {
         title: String(title),
         url,
         file_extension: String(fileExtension).replace(/^\./, ''),
         file_length: Number(fileLength) || 0,
         ...(pageCount !== undefined ? { page_count: Number(pageCount) || 0 } : {}),
         ...(previewImage !== undefined
            ? {
                 preview_image:
                    typeof previewImage === 'string' || Buffer.isBuffer(previewImage)
                       ? { url: Toolkit.resolveMedia(this.#suki, previewImage, 'image'), mime_type: 'image/jpeg' }
                       : previewImage,
              }
            : {}),
         __typename: 'GenAIFileLinkPrimitive',
      };

      const section = AIRich.newLayout('Single', primitive);
      const submessage = alert
         ? this.createAlert('GenAIFileLinkPrimitive')
         : { messageType: 2, messageText: title || url };

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah kartu file (GenAIFilePrimitive). Kalau Buffer, otomatis di-upload.
    *
    * @param {string | Buffer} url - URL file atau Buffer.
    * @param {Object} [options]
    * @param {string} [options.title=''] - Judul.
    * @param {string} [options.fileExtension='html'] - Ekstensi: 'pdf' | 'html' | 'htm' | 'json' | 'txt' | 'csv' | 'xml' | 'zip' | 'doc' | 'docx' | 'xls' | 'xlsx' | 'ppt' | 'pptx' (lainnya jadi application/octet-stream).
    * @param {string} [options.mimeType] - MIME type. Default dari ekstensi.
    * @param {number} [options.fileLength=0] - Ukuran file (byte). Default panjang Buffer.
    * @param {number} [options.pageCount] - Jumlah halaman.
    * @param {string | Buffer | Object} [options.previewImage] - Gambar preview.
    * @param {boolean} [options.textFallback=true] - true = tambah teks "File: ..." tepat setelah kartu.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addFile(url, { title = '', fileExtension = 'html', mimeType, fileLength = 0, pageCount, previewImage, textFallback = true, id, replace, insertAt } = {}) {
      const isBuffer = Buffer.isBuffer(url);
      if (!isBuffer && (typeof url !== 'string' || url.trim() === '')) {
         throw new TypeError('addFile(url) requires a non-empty url string or Buffer');
      }

      const ext = String(fileExtension).replace(/^\./, '') || 'html';
      const mimeMap = {
         pdf: 'application/pdf',
         html: 'text/html',
         htm: 'text/html',
         json: 'application/json',
         txt: 'text/plain',
         csv: 'text/csv',
         xml: 'application/xml',
         zip: 'application/zip',
         doc: 'application/msword',
         docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         xls: 'application/vnd.ms-excel',
         xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         ppt: 'application/vnd.ms-powerpoint',
         pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      };

      const resolvedMime = mimeType || mimeMap[ext.toLowerCase()] || 'application/octet-stream';
      const resolvedUrl = isBuffer
         ? Toolkit.resolveMedia(this.#suki, url, 'document', resolvedMime)
         : url;

      const primitive = {
         title: String(title),
         url: resolvedUrl,
         file_extension: ext,
         file_length: Number(fileLength) || (isBuffer ? url.length : 0),
         __typename: 'GenAIFilePrimitive',
      };

      if (pageCount !== undefined) primitive.page_count = Number(pageCount) || 0;
      if (previewImage !== undefined) {
         primitive.preview_image = (typeof previewImage === 'string' || Buffer.isBuffer(previewImage))
            ? { url: Toolkit.resolveMedia(this.#suki, previewImage, 'image', 'image/jpeg'), mime_type: 'image/jpeg' }
            : previewImage;
      }

      const section = AIRich.newLayout('Single', primitive);
      const submessage = {
         messageType: 2,
         messageText: title || 'File',
      };

      const mainId = id ?? crypto.randomUUID();

      this._addContent(section, submessage, {
         id: mainId,
         replace,
         insertAt,
      });

      if (textFallback) {
         const fallbackSection = AIRich.newLayout('Single', {
            text: `File: ${title || (isBuffer ? 'file' : url)}`,
            __typename: 'FOATextPrimitive',
         });

         this._addContent(fallbackSection, undefined, {
            insertAt: mainId,
         });
      }

      if (id === undefined) {
         const node = this._idIndex.get(mainId);
         if (node) {
            this._unregisterId(node);
            node.id = null;
         }
      }

      return this;
   }

   /**
    * Tambah gambar AI (GenAIImaginePrimitive). Kalau array, tiap gambar jadi 1 section.
    *
    * @param {string | Buffer | Array<string | Buffer>} imageUrl - URL / Buffer gambar.
    * @param {Object} [options]
    * @param {number} [options.width] - Lebar gambar.
    * @param {number} [options.height] - Tinggi gambar.
    * @param {'FAILED' | 'GENERATING' | 'READY'} [options.status='READY'] - Status gambar.
    * @param {'ANIMATE' | 'IMAGINE' | 'MEMU'} [options.imagineType='IMAGINE'] - Jenis imagine.
    * @param {string} [options.update_text] - Teks status (berguna saat GENERATING).
    * @param {boolean} [options.resolveUrl=false] - true = URL luar di-download lalu di-upload ulang ke CDN WhatsApp.
    * @param {string} [options.id] - ID unik. Hanya boleh kalau gambarnya cuma 1.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan.
    * @returns {this}
    */
   addImage(imageUrl, { width, height, status = 'READY', imagineType = 'IMAGINE', update_text, resolveUrl = false, id, replace, insertAt } = {}) {
      if (!(typeof imageUrl === 'string' || Buffer.isBuffer(imageUrl) || (Array.isArray(imageUrl) && imageUrl.every((v) => typeof v === 'string' || Buffer.isBuffer(v))))) throw new TypeError('imageUrl must be string | buffer | array of string/buffer');

      const list = Array.isArray(imageUrl) ? imageUrl.map((v) => {
         const url = Toolkit.resolveMedia(this.#suki, v, 'image', '', { resolveUrl });
         return {
            imagePreviewUrl: url,
            imageHighResUrl: url,
            sourceUrl: url
         };
      }) : (() => {
         const url = Toolkit.resolveMedia(this.#suki, imageUrl, 'image', '', { resolveUrl });
         return [{
            imagePreviewUrl: url,
            imageHighResUrl: url,
            sourceUrl: url,
         }];
      })();

      const sections = list.map(({ imagePreviewUrl }) => AIRich.newLayout('Single', {
         media: {
            url: imagePreviewUrl,
            mime_type: 'image/png',
            width,
            height,
         },
         imagine_type: imagineType,
         status: {
            status,
            update_text,
         },
         __typename: 'GenAIImaginePrimitive',
      }));

      const submessage = {
         messageType: 1,
         gridImageMetadata: {
            gridImageUrl: {
               imagePreviewUrl: list[0]?.imagePreviewUrl,
            },
            imageUrls: list,
         },
      };

      if (id && sections.length !== 1) throw new Error('Cannot assign one id to multiple image sections'); 
      return this._addContent(sections, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah grid gambar (GenAIGridLayoutViewModel berisi GenAIImagePrimitive).
    *
    * @param {string | Buffer | Object | Array<string | Buffer | Object>} [images=[]] - URL / Buffer, atau object.
    * @param {string | Buffer} [images.url] - URL gambar (alias: previewUrl, fullUrl, preview_image.url, full_image.url).
    * @param {string} [images.mime_type='image/webp'] - MIME type.
    * @param {number} [images.width=1600] - Lebar.
    * @param {number} [images.height=1600] - Tinggi.
    * @param {'DEFAULT' | 'ILLUSTRATION'} [images.image_type] - Jenis gambar per item, menimpa options.imageType.
    * @param {number | string} [images.expiration_timestamp_ms] - Waktu kedaluwarsa (ms).
    * @param {string} [images.content_hash] - Hash konten.
    * @param {Object} [options]
    * @param {'DEFAULT' | 'ILLUSTRATION'} [options.imageType] - Jenis gambar bawaan untuk semua item.
    * @param {boolean} [options.resolveUrl=false] - true = URL luar di-download lalu di-upload ulang ke CDN WhatsApp.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addImageGrid(images = [], { imageType, resolveUrl = false, id, replace, insertAt } = {}) {
      const list = Array.isArray(images) ? images : [images];
      if (!list.length) throw new TypeError('addImageGrid() requires at least one image');

      const primitives = list.map((item, idx) => {
         const isObj = item && typeof item === 'object' && !Buffer.isBuffer(item);
         const rawPreview = isObj ? (item.preview_image?.url ?? item.previewUrl ?? item.url) : item;
         const rawFull = isObj ? (item.full_image?.url ?? item.fullUrl ?? item.url ?? rawPreview) : item;

         const previewUrl = Toolkit.resolveMedia(this.#suki, rawPreview, 'image', '', { resolveUrl });
         const fullUrl = rawFull === rawPreview
            ? previewUrl
            : Toolkit.resolveMedia(this.#suki, rawFull, 'image', '', { resolveUrl });

         const mimeType = isObj ? (item.mime_type ?? item.mimeType ?? 'image/webp') : 'image/webp';
         const width = isObj ? (item.width ?? 1600) : 1600;
         const height = isObj ? (item.height ?? 1600) : 1600;
         const exp = isObj ? (item.expiration_timestamp_ms ?? item.expirationTimestampMs) : undefined;
         const contentHash = isObj ? (item.content_hash ?? item.contentHash) : undefined;
         const resolvedImageType = isObj ? (item.image_type ?? imageType) : imageType;

         const buildMedia = (url, override = {}) => ({
            url,
            mime_type: override.mime_type ?? mimeType,
            width: override.width ?? width,
            height: override.height ?? height,
            ...((override.expiration_timestamp_ms ?? exp) != null
               ? { expiration_timestamp_ms: String(override.expiration_timestamp_ms ?? exp) }
               : {}),
         });

         return {
            ...(resolvedImageType ? { image_type: resolvedImageType } : {}),
            preview_image: buildMedia(previewUrl, isObj ? item.preview_image : undefined),
            full_image: buildMedia(fullUrl, isObj ? item.full_image : undefined),
            ...(contentHash ? { content_hash: contentHash } : {}),
            __typename: 'GenAIImagePrimitive',
         };
      });

      const section = AIRich.newLayout('Grid', primitives);

      return this._addContent(section, undefined, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah video (GenAIImaginePrimitive, imagine_type 'ANIMATE').
    *
    * @param {string | Buffer | { url: string | Buffer, mime_type?: string, file_length?: number, duration?: number, thumbnail?: string | Buffer } | Array<any>} videoUrl - URL / Buffer video, atau object.
    * @param {Object} [options]
    * @param {boolean} [options.autoFill=true] - true = ukuran file, durasi, dan thumbnail dihitung otomatis dari video.
    * @param {'FAILED' | 'GENERATING' | 'READY'} [options.status='READY'] - Status video.
    * @param {number} [options.estimatedTime] - Perkiraan selesai (ms dari sekarang), buat status GENERATING.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addVideo(videoUrl, { autoFill = true, status = 'READY', estimatedTime, id, replace, insertAt } = {}) {
      const isObjectVideo = (v) => v && typeof v === 'object' && !Array.isArray(v) && v.url;

      const isValidPrimitive = typeof videoUrl === 'string' || Buffer.isBuffer(videoUrl) || isObjectVideo(videoUrl) || (Array.isArray(videoUrl) && videoUrl.every((v) => typeof v === 'string' || Buffer.isBuffer(v) || isObjectVideo(v)));
      if (!isValidPrimitive) throw new TypeError('videoUrl must be string | buffer | object | array');

      const items = Array.isArray(videoUrl) ? videoUrl : [videoUrl];
      const alert = this.createAlert('GenAIImaginePrimitive (ANIMATE)');

      const sections = [];
      const submessages = [];

      for (const item of items) {
         const isObject = isObjectVideo(item);
         const url = isObject ? Toolkit.resolveMedia(this.#suki, item.url ?? '', 'video', 'video/mp4') : Toolkit.resolveMedia(this.#suki, item, 'video', 'video/mp4');
         const bufferPromise = autoFill ? Promise.resolve(url).then((u) => Toolkit.fetchBuffer(u)) : null;
         const file_length = isObject && item.file_length != null ? item.file_length : autoFill ? bufferPromise.then((b) => b?.length ?? 0) : 0;
         const duration = isObject && item.duration != null ? item.duration : autoFill ? bufferPromise.then((b) => Toolkit.getMp4Duration(b, { silent: true })) : 0;
         const thumbnail = isObject && item.thumbnail ? Toolkit.resolveMedia(this.#suki, item.thumbnail, 'image', '', {
            result: 'base64',
            resize: true,
            width: 300,
            height: 300
         }) : autoFill ? bufferPromise?.then((b) => Toolkit.getMp4Preview(b, {
            time: 0,
            result: 'base64'
         })) : null;

         sections.push(AIRich.newLayout('Single', {
            media: {
               url,
               mime_type: isObject ? (item.mime_type ?? 'video/mp4') : 'video/mp4',
               file_length,
               duration
            },
            imagine_type: 'ANIMATE',
            status: {
               status,
               estimated_completion_time: estimatedTime != null ? Math.floor((Date.now() + estimatedTime) / 1000) : undefined,
            },
            thumbnail: {
               raw_media: thumbnail,
            },
            __typename: 'GenAIImaginePrimitive',
         }));
      }

      if (alert !== undefined) {
         submessages.push(alert);
      }

      if (submessages.length > 1) throw new Error('Video content can only have one submessage');
      return this._addContent(sections, submessages[0], {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah kartu produk (GenAIProductItemCardPrimitive). Kalau array jadi carousel.
    *
    * @param {Object | Object[]} [data={}] - Satu atau beberapa produk.
    * @param {string} [data.title] - Nama produk.
    * @param {string} [data.brand] - Brand.
    * @param {string} [data.price] - Harga.
    * @param {string} [data.sale_price] - Harga diskon.
    * @param {string} [data.product_url] - Link produk (alias: url).
    * @param {'CATALOG' | 'MARKETPLACE'} [data.source_type] - Asal produk.
    * @param {string | Buffer} [data.image_url] - Gambar utama (alias: image).
    * @param {string | Buffer} [data.icon_url] - Gambar tambahan (alias: icon).
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addProduct(data = {}, { id, replace, insertAt } = {}) {
      if (!((data && typeof data === 'object' && !Array.isArray(data)) || (Array.isArray(data) && data.every((item) => item && typeof item === 'object' && !Array.isArray(item))))) throw new TypeError('Product items must be an object or an array of objects');
      const items = Array.isArray(data) ? data : [data];

      const product = items.map((item) => ({
         title: item.title,
         brand: item.brand,
         price: item.price,
         sale_price: item.sale_price,
         product_url: item.product_url ?? item.url,
         ...(item.source_type ? { source_type: item.source_type } : {}),
         image: {
            url: Toolkit.resolveMedia(this.#suki, item.image_url ?? item.image, 'image'),
         },
         additional_images: [{
            url: Toolkit.resolveMedia(this.#suki, item.icon_url ?? item.icon, 'image'),
         }],
         __typename: 'GenAIProductItemCardPrimitive',
      }));

      const section = AIRich.newLayout(Array.isArray(data) ? 'HScroll' : 'Single', Array.isArray(data) ? product : product[0]);
      const submessage = this.createAlert('GenAIProductItemCardPrimitive');

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah kartu upsell / ajakan (GenAIMetaSubsQuotaUpsellPrimitive).
    *
    * @param {Object} data
    * @param {'LOGIN_REQUIRED' | 'MUSE_UPSELL' | 'VIBES_VIDEO_BLOCK'} [data.kind] - Jenis kartu.
    * @param {string} data.title - Judul (wajib).
    * @param {string} [data.body=''] - Isi.
    * @param {string} [data.body_line1=''] - Baris isi 1.
    * @param {string} [data.body_line2=''] - Baris isi 2.
    * @param {Array<Object>} [data.buttons=[]] - Tombol.
    * @param {string} [data.buttons[].label=''] - Teks tombol.
    * @param {'DEEPLINK' | 'DISMISS' | 'FOLLOW_UP_PROMPT' | 'OPEN_MUSE'} [data.buttons[].action='DEEPLINK'] - Aksi tombol.
    * @param {'PRIMARY' | 'SECONDARY'} [data.buttons[].style] - Gaya tombol.
    * @param {string} [data.buttons[].deeplink=''] - Deeplink (dipakai kalau action 'DEEPLINK'). Ejaan lama "deepplink" masih diterima.
    * @param {string} [data.buttons[].prompt_text] - Teks prompt (dipakai kalau action 'FOLLOW_UP_PROMPT').
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addQuotaUpsell(data, { id, replace, insertAt } = {}) {
      if (typeof data !== 'object') throw new TypeError('Data must be a object');
      if (!data?.title) throw new TypeError('Where title?');

      const section = AIRich.newLayout('Single', {
         ...(data?.kind ? { kind: data.kind } : {}),
         title: data.title,
         body: data?.body || '', 
         body_line1: data?.body_line1 || '', 
         body_line2: data?.body_line2 || '', 
         buttons: (data?.buttons || []).map((b) => ({
         	label: b?.label || '',
         	...(b?.style ? { style: b.style } : {}),
         	...(b?.prompt_text ? { prompt_text: b.prompt_text } : {}),
         	action: b?.action || 'DEEPLINK', 
         	deeplink: b?.deeplink ?? b?.deepplink ?? ''
         })), 
         __typename: 'GenAIMetaSubsQuotaUpsellPrimitive',
      });

      const submessages = [{
         messageType: 2,
         messageText: data.title,
      }];

      return this._addContent(section, submessages, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah kartu post sosmed (GenAIPostPrimitive). Kalau array jadi carousel.
    *
    * @param {Object | Object[]} [data={}] - Satu atau beberapa post.
    * @param {string} [data.title] - Judul.
    * @param {string} [data.subtitle] - Subjudul.
    * @param {string} [data.username] - Username.
    * @param {string | Buffer} [data.profile_picture_url] - Foto profil (alias: profile_url, profile).
    * @param {boolean} [data.is_verified=false] - Centang verified (alias: verified).
    * @param {string | Buffer} [data.thumbnail_url] - Thumbnail (alias: thumbnail).
    * @param {string} [data.post_caption] - Caption (alias: caption).
    * @param {number} [data.likes_count=0] - Jumlah like (alias: like).
    * @param {number} [data.comments_count=0] - Jumlah komentar (alias: comment).
    * @param {number} [data.shares_count=0] - Jumlah share (alias: share).
    * @param {string} [data.post_url] - Link post (alias: url).
    * @param {string} [data.post_deeplink] - Deeplink (alias: deeplink). Default pakai post_url.
    * @param {'FACEBOOK' | 'INSTAGRAM' | 'THREADS'} [data.source_app='INSTAGRAM'] - Asal post (alias: source).
    * @param {string} [data.footer_label] - Teks footer (alias: footer).
    * @param {string | Buffer} [data.footer_icon] - Icon footer (alias: icon).
    * @param {'LANDSCAPE' | 'PORTRAIT'} [data.orientation='LANDSCAPE'] - Orientasi.
    * @param {'GROUP_POST' | 'PAGE_POST'} [data.post_type='PAGE_POST'] - Jenis post.
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addPost(data = {}, { id, replace, insertAt } = {}) {
      if (!((data && typeof data === 'object' && !Array.isArray(data)) || (Array.isArray(data) && data.every((item) => item && typeof item === 'object' && !Array.isArray(item))))) throw new TypeError('Post items must be an object or an array of objects');
      const posts = Array.isArray(data) ? data : [data];

      const primitives = posts.map((p) => ({
         title: p.title ?? '',
         subtitle: p.subtitle ?? '',
         username: p.username ?? '',
         profile_picture_url: Toolkit.resolveMedia(this.#suki, p.profile_picture_url ?? p.profile_url ?? p.profile ?? '', 'image'),
         is_verified: !!(p.is_verified || p.verified),
         thumbnail_url: Toolkit.resolveMedia(this.#suki, p.thumbnail_url ?? p.thumbnail ?? '', 'image'),
         post_caption: p.post_caption ?? p.caption ?? '',
         likes_count: p.likes_count ?? p.like ?? 0,
         comments_count: p.comments_count ?? p.comment ?? 0,
         shares_count: p.shares_count ?? p.share ?? 0,
         post_url: p.post_url ?? p.url ?? '',
         post_deeplink: p.post_deeplink ?? p.deeplink ?? p.post_url ?? p.url ?? '',
         source_app: p.source_app || p.source || 'INSTAGRAM',
         footer_label: p.footer_label ?? p.footer ?? '',
         footer_icon: Toolkit.resolveMedia(this.#suki, p.footer_icon ?? p.icon ?? '', 'image'),
         is_carousel: posts.length > 1,
         orientation: p.orientation ?? 'LANDSCAPE',
         post_type: p.post_type ?? 'PAGE_POST',
         __typename: 'GenAIPostPrimitive',
      }));

      const section = AIRich.newLayout('HScroll', primitives);
      const submessage = this.createAlert('GenAIPostPrimitive');

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah kartu entitas ringkas (GenAICompactEntityPrimitive): profil, page, grup, atau event.
    *
    * @param {Object | Object[]} [data={}] - Satu atau beberapa entitas.
    * @param {string} [data.title] - Judul.
    * @param {string} [data.subtitle] - Subjudul.
    * @param {string} [data.secondary_subtitle] - Subjudul kedua.
    * @param {number} [data.entity_id] - ID entitas (default angka acak 10 digit).
    * @param {string} [data.entity_url] - Link entitas (alias: url).
    * @param {'CALENDAR_EVENT' | 'GROUP' | 'INSTAGRAM_ACCOUNT' | 'PAGE' | 'PERSON'} [data.entity_type='PAGE'] - Jenis entitas (alias: type).
    * @param {'FOLLOW' | 'JOIN' | 'LEAVE' | 'MESSAGE' | 'UNFOLLOW' | 'VIEW_DETAILS'} [data.action_type='FOLLOW'] - Tombol aksi (alias: action).
    * @param {boolean} [data.is_verified=false] - Centang verified (alias: verified).
    * @param {string | Buffer | { url?: string, url_fallback?: string }} [data.image] - Gambar (alias: image_url).
    * @param {Object} [options]
    * @param {'Single' | 'HScroll' | 'VStack' | 'Grid' | 'ActionRow'} [options.layout] - Default 'Single' kalau 1 data, 'HScroll' kalau array.
    * @param {boolean} [options.alert] - Default ikut unsupportedTypeAlert builder.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addCompactEntity(data = {}, { layout, alert, id, replace, insertAt, ...options } = {}) {
      if (!((data && typeof data === 'object' && !Array.isArray(data)) || (Array.isArray(data) && data.every((item) => item && typeof item === 'object' && !Array.isArray(item))))) {
         throw new TypeError('Compact entity must be an object or an array of objects');
      }

      const isArray = Array.isArray(data);
      const items = isArray ? data : [data];

      const entities = items.map((item) => {
         const isImgObj = item.image && typeof item.image === 'object' && !Buffer.isBuffer(item.image);
         const rawImage = isImgObj ? (item.image.url ?? '') : (item.image ?? item.image_url ?? item.imageUrl ?? '');
         const rawFallback = isImgObj
            ? (item.image.url_fallback ?? item.image.fallback ?? item.url_fallback ?? item.urlFallback ?? '')
            : (item.url_fallback ?? item.urlFallback ?? '');

         const imageUrl = rawImage ? Toolkit.resolveMedia(this.#suki, rawImage, 'image') : '';
         const fallbackUrl = rawFallback ? Toolkit.resolveMedia(this.#suki, rawFallback, 'image') : imageUrl;

         return {
            __typename: 'GenAICompactEntityPrimitive',
            title: item.title ?? '',
            subtitle: item.subtitle ?? '',
            secondary_subtitle: item.secondary_subtitle ?? item.secondarySubtitle ?? '',
            entity_id: item.entity_id ?? item.entityId ?? (typeof item.id === 'number' ? item.id : Math.floor(1000000000 + Math.random() * 9000000000)),
            entity_url: item.entity_url ?? item.entityUrl ?? item.url ?? '',
            entity_type: item.entity_type ?? item.entityType ?? item.type ?? 'PAGE',
            action_type: item.action_type ?? item.actionType ?? item.action ?? 'FOLLOW',
            is_verified: Boolean(item.is_verified ?? item.isVerified ?? item.verified),
            ...(imageUrl ? {
               image: {
                  url: imageUrl,
                  ...(fallbackUrl ? { url_fallback: fallbackUrl } : {}),
               },
            } : {}),
         };
      });

      const section = isArray && layout === 'Single'
         ? entities.map((entity) => AIRich.newLayout('Single', entity, options))
         : AIRich.newLayout(layout ?? (isArray ? 'HScroll' : 'Single'), isArray ? entities : entities[0], options);

      const useAlert = alert ?? this._unsupportedTypeAlert;
      const submessage = useAlert ? this.createAlert('GenAICompactEntityPrimitive') : undefined;

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah placeholder waktu yang diformat client (GenAITimestampPlaceholderPrimitive).
    *
    * @param {number | Date | string} [timestamp=sekarang] - Unix detik / milidetik, Date, atau string tanggal ISO.
    * @param {Object} [options]
    * @param {string} [options.format='RELATIVE'] - Format tampilan.
    * @param {boolean} [options.alert=false] - true = tambah submessage UNSUPPORTED_TYPE.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addTimestamp(timestamp = Math.floor(Date.now() / 1000), { format = 'RELATIVE', alert = false, id, replace, insertAt } = {}) {
      let sec;
      if (timestamp instanceof Date) {
         sec = Math.floor(timestamp.getTime() / 1000);
      } else if (typeof timestamp === 'string') {
         const parsed = Date.parse(timestamp);
         if (Number.isNaN(parsed)) throw new TypeError('addTimestamp() received an invalid date string');
         sec = Math.floor(parsed / 1000);
      } else if (typeof timestamp === 'number' && Number.isFinite(timestamp)) {
         sec = timestamp > 1e12 ? Math.floor(timestamp / 1000) : Math.floor(timestamp);
      } else {
         throw new TypeError('addTimestamp() requires a Unix timestamp (number), Date, or valid ISO date string');
      }

      const section = AIRich.newLayout('Single', {
         timestamp_sec: sec,
         format: String(format),
         __typename: 'GenAITimestampPlaceholderPrimitive',
      });

      const submessage = alert ? this.createAlert('GenAITimestampPlaceholderPrimitive') : undefined;

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah kartu transparansi personalisasi (GenAIP13NTransparencyPrimitive).
    *
    * @param {Object} data
    * @param {string} data.title - Judul (wajib).
    * @param {string} [data.subtitle] - Subjudul.
    * @param {Array<[string, string] | { label: string, value: string }>} [data.signals] - Daftar sinyal [label, value].
    * @param {Object} [options]
    * @param {boolean} [options.alert=false] - true = tambah submessage UNSUPPORTED_TYPE.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addP13NTransparency(data = {}, { alert = false, id, replace, insertAt } = {}) {
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
         throw new TypeError('addP13NTransparency() requires a plain object');
      }
      if (!data.title) {
         throw new TypeError('addP13NTransparency() requires a "title"');
      }

      const rawSignals = Array.isArray(data.signals)
         ? data.signals
         : Array.isArray(data.ui_signals?.signals)
            ? data.ui_signals.signals
            : [];

      const signals = rawSignals.map((s) => {
         if (Array.isArray(s)) {
            return {
               __typename: 'GenAIP13nUiSignalValue',
               label: String(s[0] ?? ''),
               value: String(s[1] ?? ''),
            };
         }
         return {
            __typename: s?.__typename ?? 'GenAIP13nUiSignalValue',
            label: String(s?.label ?? ''),
            value: String(s?.value ?? ''),
         };
      });

      const primitive = {
         title: String(data.title),
         ...(data.subtitle !== undefined ? { subtitle: String(data.subtitle) } : {}),
         ...(signals.length > 0
            ? {
                 ui_signals: {
                    __typename: 'GenAIP13nUiSignals',
                    signals,
                 },
              }
            : {}),
         __typename: 'GenAIP13NTransparencyPrimitive',
      };

      const section = AIRich.newLayout('Single', primitive);
      const submessage = alert ? this.createAlert('GenAIP13NTransparencyPrimitive') : undefined;

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah baris teks kecil / redup (GenAIMetadataTextPrimitive).
    *
    * @param {string} text
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addMetadata(text, { id, replace, insertAt } = {}) {
      if (typeof text !== 'string') throw new TypeError('Text must be a string');

      const section = AIRich.newLayout('Single', {
         text,
         __typename: 'GenAIMetadataTextPrimitive',
      });

      const submessage = {
         messageType: 2,
         messageText: text,
      };

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah baris tips berawalan "ⓘ " (GenAIMetadataTextPrimitive).
    *
    * @param {string} text
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addTip(text, { id, replace, insertAt } = {}) {
      if (typeof text !== 'string') throw new TypeError('Text must be a string');

      const section = AIRich.newLayout('Single', {
         text: 'ⓘ ' + text,
         __typename: 'GenAIMetadataTextPrimitive',
      });

      const submessage = {
         messageType: 2,
         messageText: text,
      };

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah widget aplikasi pihak ketiga (GenAI3PExtWidgetPrimitive), contoh kartu Google Calendar.
    * Tombol (actions) hanya bisa diklik di WhatsApp kalau state-nya 'PENDING'.
    *
    * @param {Object | Object[]} data - Satu atau beberapa widget.
    * @param {string} [data.title] - Judul header.
    * @param {Object} [data.header] - Field header tambahan.
    * @param {string} [data.header.subtitle] - Subjudul header.
    * @param {'APPLE_HEALTH' | 'GMAIL' | 'GOOGLE_CALENDAR' | 'GOOGLE_CONTACTS' | 'GOOGLE_DRIVE' | 'GOOGLE_HEALTH_CONNECT' | 'OPENTABLE' | 'OUTLOOK_CALENDAR' | 'OUTLOOK_CONTACTS' | 'OUTLOOK_MAIL' | 'TICKETMASTER'} [data.header.integration] - Aplikasi sumber.
    * @param {string} [data.header.icon_url] - Icon.
    * @param {Array<Object>} [data.sections] - Section tanggal berisi event.
    * @param {string} [data.sections[].date_label] - Label tanggal.
    * @param {string} [data.sections[].title] - Judul section.
    * @param {Array<Object>} [data.sections[].events] - Daftar event.
    * @param {string} [data.sections[].events[].event_id] - ID event.
    * @param {string} data.sections[].events[].title - Judul event.
    * @param {string} [data.sections[].events[].subtitle] - Subjudul.
    * @param {string} [data.sections[].events[].location] - Lokasi.
    * @param {number} [data.sections[].events[].start_time_utc_seconds] - Mulai (detik UTC).
    * @param {number} [data.sections[].events[].end_time_utc_seconds] - Selesai (detik UTC).
    * @param {'CANCELLED' | 'CONFIRMED' | 'PENDING'} [data.sections[].events[].state] - Status event.
    * @param {'CREATE' | 'DELETE' | 'UPDATE'} [data.sections[].events[].operation] - Operasi event.
    * @param {Array<{ name?: string, email?: string }>} [data.sections[].events[].attendees] - Peserta.
    * @param {Array<Object>} [data.actions] - Tombol CTA.
    * @param {string} data.actions[].label - Teks tombol.
    * @param {'CANCELLED' | 'CONFIRMED' | 'PENDING'} [data.actions[].state='PENDING'] - Status tombol.
    * @param {'CANCEL' | 'CONFIRM' | 'OTHER'} [data.actions[].kind='OTHER'] - Jenis tombol.
    * @param {'TAP_TO_CONFIRM_CANCEL_EVENT' | 'TAP_TO_CONFIRM_CREATE_EVENT' | 'TAP_TO_CONFIRM_UPDATE_EVENT'} [data.actions[].analytics_action] - Aksi analytics.
    * @param {string} [data.actions[].tool_call_id] - ID tool call (alias: id).
    * @param {{ label?: string }} [data.actions[].toast] - Toast setelah diklik.
    * @param {Object} [data.body] - Field body tambahan (menimpa hasil bawaan).
    * @param {Object} [options]
    * @param {'Single' | 'HScroll' | 'VStack' | 'Grid' | 'ActionRow'} [options.layout] - Default 'Single' kalau 1 data, 'HScroll' kalau array.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addWidget(data, { layout, id, replace, insertAt, ...options } = {}) {
      if (!((data && typeof data === 'object' && !Array.isArray(data)) || (Array.isArray(data) && data.every((item) => item && typeof item === 'object' && !Array.isArray(item))))) throw new TypeError('Widget must be an object or an array of objects');

      const isArray = Array.isArray(data);
      const items = isArray ? data : [data];

      const widgets = items.map((item) => ({
         __typename: 'GenAI3PExtWidgetPrimitive',
         header: {
            __typename: 'GenAI3PExtWidgetStandardHeader',
            title: item.title ?? '',
            ...(item.header ?? {}),
         },
         body: {
            __typename: 'GenAI3PExtCalendarEventList',
            sections: item.sections ?? [],
            ctas: (item.actions ?? []).map((action) => ({
               __typename: 'GenAI3PExtWidgetCTA',
               label: action.label ?? '',
               state: action.state ?? 'PENDING',
               kind: action.kind ?? 'OTHER',
               ...(action.analytics_action ? { analytics_action: action.analytics_action } : {}),
               tool_call_id: action.tool_call_id ?? action.id ?? '',
               ...(action.toast && {
                  toast: {
                     __typename: 'GenAI3PExtWidgetToast',
                     label: action.toast.label ?? action.label ?? '',
                  },
               }),
            })),
            ...(item.body ?? {}),
         },
      }));

      const section = AIRich.newLayout(layout ?? (isArray ? 'HScroll' : 'Single'), isArray ? widgets : widgets[0], options);
      const submessage = this.createAlert('GenAI3PExtWidgetStandardHeader');

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }
   
   /**
    * Tambah widget skor pertandingan (GenAISportsWidgetPrimitive).
    *
    * @param {Object | Object[]} [data={}] - Satu atau beberapa pertandingan.
    * @param {string} [data.game_id=''] - ID pertandingan.
    * @param {'EURO' | 'NBA' | 'NFL' | 'WORLD_CUP'} [data.league='WORLD_CUP'] - Liga.
    * @param {'POSTSEASON' | 'PRESEASON' | 'REGULAR'} [data.season_type] - Jenis musim.
    * @param {'FINAL' | 'LIVE' | 'SCHEDULED'} [data.status='SCHEDULED'] - Status pertandingan.
    * @param {string} [data.status_detail=''] - Detail status (contoh: "45'").
    * @param {number} [data.start_time_utc_seconds] - Waktu mulai (detik UTC). Default sekarang.
    * @param {{ name?: string, city?: string, state?: string, country?: string }} [data.venue] - Stadion.
    * @param {{ group_name?: string, name?: string }} [data.group] - Grup / babak.
    * @param {Object} [data.content] - Isi pertandingan. Bisa berisi home_team, away_team, home_score, away_score sendiri (menimpa field di atas).
    * @param {'GenAISoccerGameContent' | 'GenAIAmericanFootballGameContent'} [data.content.__typename] - Default 'GenAIAmericanFootballGameContent' kalau league 'NFL', selain itu 'GenAISoccerGameContent'.
    * @param {{ name?: string, abbreviation?: string, country_code?: string, image?: string | Buffer }} [data.home_team] - Tim tuan rumah. image dipakai sebagai bendera / logo.
    * @param {{ name?: string, abbreviation?: string, country_code?: string, image?: string | Buffer }} [data.away_team] - Tim tamu.
    * @param {number} [data.home_score=0] - Skor tuan rumah.
    * @param {number} [data.away_score=0] - Skor tamu.
    * @param {Object} [options]
    * @param {'Single' | 'HScroll' | 'VStack' | 'Grid' | 'ActionRow'} [options.layout] - Default 'Single' kalau 1 data, 'HScroll' kalau array.
    * @param {boolean} [options.alert] - false = tanpa submessage UNSUPPORTED_TYPE. Default pakai alert.
    * @param {boolean} [options.resolveUrl=true] - true = gambar tim di-download lalu di-upload ulang ke CDN WhatsApp.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addSportsWidget(data = {}, { layout, alert, id, replace, insertAt, resolveUrl = true, ...options } = {}) {
      const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

      if (!(isObject(data) || (Array.isArray(data) && data.length > 0 && data.every(isObject)))) {
         throw new TypeError('SportsWidget must be an object or a non-empty array of objects');
      }

      const isArray = Array.isArray(data);
      const items = isArray ? data : [data];

      const buildTeam = (team = {}) => {
         const rawImage = team.image ?? team.icon?.image?.url ?? team.icon_url;
         const rawFlag = team.flag ?? team.flag_url ?? rawImage;
         const resolvedFlag = rawFlag
            ? Toolkit.resolveMedia(this.#suki, rawFlag, 'image', '', { resolveUrl })
            : (team.icon?.image?.url ?? '');

         return {
            ...team,
            name: team.name ?? '',
            abbreviation: team.abbreviation ?? '',
            icon: {
               ...(team.icon ?? {}),
               country_code: team.country_code ?? team.icon?.country_code ?? '',
               image: {
                  ...(team.icon?.image ?? {}),
                  url: resolvedFlag ?? team.icon?.image?.url ?? '',
               },
            },
         };
      };

      const widgets = items.map((item) => {
         const {
            game_id = '',
            league = 'WORLD_CUP',
            season_type,
            status = 'SCHEDULED',
            start_time_utc_seconds,
            status_detail = '',
            venue = {},
            group = {},
            content = {},
            home_team,
            away_team,
            home_score,
            away_score,
            ...rest
         } = item;

         const resolvedHomeTeam = content.home_team ?? home_team ?? {};
         const resolvedAwayTeam = content.away_team ?? away_team ?? {};
         const resolvedHomeScore = content.home_score ?? home_score ?? 0;
         const resolvedAwayScore = content.away_score ?? away_score ?? 0;
         const defaultContentType = String(league).toUpperCase() === 'NFL'
            ? 'GenAIAmericanFootballGameContent'
            : 'GenAISoccerGameContent';

         return {
            ...rest,
            __typename: 'GenAISportsWidgetPrimitive',
            game_id: String(game_id),
            league: String(league),
            ...(season_type ? { season_type: String(season_type) } : {}),
            status: String(status),
            start_time_utc_seconds: start_time_utc_seconds ?? Math.floor(Date.now() / 1000),
            status_detail: String(status_detail),
            venue: {
               ...venue,
               name: venue.name ?? '',
               city: venue.city ?? '',
               state: venue.state ?? '',
               country: venue.country ?? '',
            },
            group: {
               ...group,
               group_name: group.group_name ?? '',
               name: group.name ?? '',
            },
            content: {
               ...content,
               __typename: content.__typename ?? defaultContentType,
               home_team: buildTeam(resolvedHomeTeam),
               away_team: buildTeam(resolvedAwayTeam),
               home_score: Number(resolvedHomeScore),
               away_score: Number(resolvedAwayScore),
            },
         };
      });

      const section = isArray && layout === 'Single'
         ? widgets.map((w) => AIRich.newLayout('Single', w, options))
         : AIRich.newLayout(layout ?? (isArray ? 'HScroll' : 'Single'), isArray ? widgets : widgets[0], options);

      const submessage = alert === false ? undefined : this.createAlert('GenAISportsWidgetPrimitive');

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Tambah tombol aksi footer (GenAIFooterActionPrimitive).
    *
    * @param {Object | Object[]} data - Satu atau beberapa tombol.
    * @param {string} [data.text] - Teks tombol (alias: cta_text).
    * @param {'CANCEL_REASONING' | 'COPY_LINK' | 'DOWNLOAD_MEDIA' | 'GENERATE_IMAGE' | 'OPEN_FULL_VIEW' | 'REMIX_MEDIA' | 'UPGRADE_TO_SUBS' | 'USE_TEMPLATE'} [data.type='COPY_LINK'] - Jenis aksi (alias: cta_type).
    * @param {string} [data.url] - URL tujuan (alias: cta_url).
    * @param {Object} [options]
    * @param {'Single' | 'HScroll' | 'VStack' | 'Grid' | 'ActionRow'} [options.layout] - Default 'Single' kalau 1 data, 'HScroll' kalau array.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addFooterAction(data, { layout, id, replace, insertAt, ...options } = {}) {
      if (!((data && typeof data === 'object' && !Array.isArray(data)) || (Array.isArray(data) && data.every((item) => item && typeof item === 'object' && !Array.isArray(item))))) throw new TypeError('Footer action must be an object or an array of objects');

      const isArray = Array.isArray(data);
      const items = isArray ? data : [data];

      const actions = items.map((item) => ({
         __typename: 'GenAIFooterActionPrimitive',
         cta_text: item.text ?? item.cta_text ?? '',
         cta_type: item.type ?? item.cta_type ?? 'COPY_LINK',
         cta_url: item.url ?? item.cta_url ?? '',
      }));

      const section = AIRich.newLayout(layout ?? (isArray ? 'HScroll' : 'Single'), isArray ? actions : actions[0], options);
      const submessage = this.createAlert('GenAIFooterActionPrimitive');

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Menambahkan pill saran prompt lanjutan (GenAIFollowUpSuggestionPillPrimitive).
    *
    * @param {string | Object | Array<string | Object>} suggestion - Teks saran, atau object, atau array campuran keduanya. String = prompt_type 'SUGGESTED_PROMPT'.
    * @param {string} [suggestion.prompt_text] - Teks prompt (alias: text).
    * @param {'AI_LOOKUP' | 'GENERIC_PROMPT' | 'ICEBREAKERS' | 'META_AI_FAB_HINT' | 'META_AI_TEXT_CONVERSATION_STARTER' | 'META_AI_VOICE_CONVERSATION_STARTER' | 'NULL_STATE_PROMPT' | 'SUGGESTED_PROMPT' | 'THREADVIEW_SUGGESTED_PROMPT' | 'THREADVIEW_USER_INPUT_PROMPT' | 'THREAD_SURFING_PROMPT' | 'TYPEAHEAD_SUGGESTED_PROMPT' | 'USER_INPUT_PROMPT'} [suggestion.prompt_type='SUGGESTED_PROMPT'] - Jenis prompt.
    * @param {'ADD' | 'ANIMATE' | 'FRAME' | 'LIGHT' | 'OTHER' | 'RETOUCH' | 'SCENE' | 'STYLE'} [suggestion.category] - Kategori saran.
    * @param {'CONVERSATION' | 'META_AI' | 'MUSE'} [suggestion.destination] - Tujuan saat diklik.
    * @param {Object} [options]
    * @param {boolean} [options.scroll=true] - true = 'HScroll', false = 'ActionRow' (kalau lebih dari 1 saran).
    * @param {'Single' | 'HScroll' | 'VStack' | 'Grid' | 'ActionRow'} [options.layout] - Paksa layout. Default 'Single' kalau 1 saran.
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addSuggest(suggestion, { scroll = true, layout, id, replace, insertAt } = {}) {
      const isSuggestItem = (v) => typeof v === 'string' || (v && typeof v === 'object' && !Array.isArray(v) && typeof (v.prompt_text ?? v.text) === 'string');
      if (!(isSuggestItem(suggestion) || (Array.isArray(suggestion) && suggestion.length > 0 && suggestion.every(isSuggestItem)))) throw new TypeError('Suggestion must be a string, suggestion object, or non-empty array of them');

      const rawList = Array.isArray(suggestion) ? suggestion : [suggestion];
      const suggest = rawList.map((item) => {
         if (typeof item === 'string') {
            return {
               prompt_text: item,
               prompt_type: 'SUGGESTED_PROMPT',
               __typename: 'GenAIFollowUpSuggestionPillPrimitive',
            };
         }
         return {
            prompt_text: item.prompt_text ?? item.text ?? '',
            prompt_type: item.prompt_type ?? 'SUGGESTED_PROMPT',
            ...(item.category ? { category: item.category } : {}),
            ...(item.destination ? { destination: item.destination } : {}),
            __typename: 'GenAIFollowUpSuggestionPillPrimitive',
         };
      });

      const type = layout ?? (suggest.length === 1 ? 'Single' : scroll ? 'HScroll' : 'ActionRow');

      const section = AIRich.newLayout(type, type === 'Single' ? suggest[0] : suggest, {
         __typename: 'GenAIUnifiedResponseSection',
      });

      const submessage = this.createAlert('GenAIFollowUpSuggestionPillPrimitive');

      return this._addContent(section, submessage, {
         id,
         replace,
         insertAt,
      });
   }

   /**
    * Rakit semua section, layar sekunder, dan submessage jadi payload siap kirim.
    *
    * @param {Object} [options]
    * @param {boolean} [options.bypassDownload=true] - Dipakai send(): true = kirim edit susulan.
    * @param {boolean} [options.forwarded=true] - true = tandai sebagai forward dari bot AI.
    * @param {boolean} [options.notification=false] - true = tambah sessionTransparencyMetadata.
    * @param {boolean} [options.includesUnifiedResponse=true] - true = isi unifiedResponse.data (base64).
    * @param {boolean} [options.includesSubmessages=true] - true = sertakan submessages lama.
    * @param {boolean} [options.includeSignatureProof=true] - true = sisipkan proof Ed25519 Itsuki jika signing key tersedia.
    * @param {Object} [options.quoted] - WAMessage yang di-reply.
    * @param {string} [options.quotedParticipant] - JID peserta pesan yang di-reply (buat grup).
    * @returns {Promise<Object>} Payload pesan.
    */
   async build({ bypassDownload = true, forwarded = true, notification = false, includesUnifiedResponse = true, includesSubmessages = true, includeSignatureProof = true, quoted, quotedParticipant, ...options } = {} ) {
      const forward = forwarded ? {
         forwardingScore: 1,
         isForwarded: true,
         botMessageSharingInfo: {
            botEntryPointOrigin: 'CHATLIST',
            forwardScore: 1,
         },
      } : {};

      const notif = notification ? {
         sessionTransparencyMetadata: {
            disclaimerText: '~ Suki',
            hcaId: `hca_${Date.now()}`,
            sessionTransparencyType: 1
         },
      } : {};

      const qObj = quoted ? {
         stanzaId: quoted?.key?.id || quoted?.id,
         participant: quotedParticipant || quoted?.key?.participant || quoted?.participant || quoted?.key?.remoteJid,
         quotedType: 0,
         quotedMessage: typeof quoted === 'object' && quoted !== null ? (quoted.message ?? quoted) : undefined,
      } : {};

      const sections = this._footer ? [
         ...(await waitAllPromises(this._sections)),
         AIRich.newLayout('Single', {
            text: this._footer,
            __typename: 'GenAIMetadataTextPrimitive'
         }),
      ] : [...(await waitAllPromises(this._sections))];
      
      const embeddedScreens = this._embeddedScreens.length > 0
         ? await waitAllPromises(this._embeddedScreens)
         : [];         

      if (this._dynamic) {
         this.refreshResponseId();
         this.refreshBotResponseId();
      }

      const unifiedResponseData = includesUnifiedResponse
         ? Buffer.from(Toolkit.stringifyEscaped({
            response_id: this._responseId,
            sections,
            ...(this._embeddedScreens.length > 0 ? { embedded_screens: embeddedScreens } : {})
         })).toString('base64')
         : '';

      this._lastSignature = includeSignatureProof && this._signingPrivateKey && unifiedResponseData
         ? AIRich.createSignatureMetadata({
            privateKey: this._signingPrivateKey,
            keyId: this._signingKeyId,
            responseId: this._responseId,
            botResponseId: this._botResponseId,
            unifiedResponseData,
         })
         : null;

      const verificationMetadata = this._lastSignature
         ? AIRich.generateVerificationMetadata(this._lastSignature)
         : undefined;

      const message = {
         messageContextInfo: {
            deviceListMetadata: {},
            deviceListMetadataVersion: 2,
            botMetadata: {
               messageDisclaimerText: this._title,
               ...notif,
               ...(verificationMetadata ? { verificationMetadata } : {}),
               botResponseId: this._botResponseId,
            },
         },
         ...this._extraPayload,
         botForwardedMessage: {
            message: {
               richResponseMessage: {
                  messageType: 1,
                  submessages: includesSubmessages ? await waitAllPromises(this._submessages) : [],
                  unifiedResponse: {
                     data: unifiedResponseData
                  },
                  contextInfo: {
                     ...forward,
                     ...qObj,
                     ...this._contextInfo
                  },
               },
            },
         },
      };
      return message;
   }

   async buildSigned(options = {}) {
      const message = await this.build(options);
      const signature = this.getLastSignature();
      if (!signature) throw new Error('Signing key is not configured or unifiedResponse is disabled');
      return { message, signature };
   }

   /**
    * Bungkus payload jadi protocolMessage edit (type 14).
    *
    * @param {string} targetJid - JID chat.
    * @param {string} targetId - ID pesan yang diedit.
    * @param {Object} [options]
    * @param {Object} [options.msg] - Payload hasil build(). Kalau kosong dibuild otomatis.
    * @returns {Promise<Object>}
    */
   async buildEdit(targetJid, targetId, { msg, ...options } = {}) {
      if (!msg) {
         const buik = await this.build(options)
         msg = buik
      }

      const editedMessage = msg;
      if (!editedMessage) throw new Error('buildEdit: msg does not contain botForwardedMessage');

      return {
         botForwardedMessage: {
            message: {
               protocolMessage: {
                  key: {
                     remoteJid: targetJid,
                     fromMe: true,
                     id: targetId
                  },
                  type: 14,
                  editedMessage,
               },
            },
         },
      };
   }

   /**
    * Kirim edit ke pesan rich yang sudah terkirim.
    *
    * @param {string} [jid] - JID chat. Default dari pesan terakhir yang dikirim.
    * @param {string} [id] - ID pesan. Default dari pesan terakhir yang dikirim.
    * @param {Object} [options]
    * @param {Object} [options.msg] - Payload hasil build().
    * @param {Array} [options.additionalNodes=[]] - Node tambahan.
    * @returns {Promise<Object>}
    */
   async sendEdit(jid, id, { msg, messageId, additionalNodes = [], ...options } = {}) {
      jid = jid ?? this._lastMessageKey?.remoteJid;
      id = id ?? this._lastMessageKey?.id;
      if (!jid) throw new Error('JID is required');
      if (!id) throw new Error('Message id is required');

      const msgEdit = await this.buildEdit(jid, id, {
         msg,
         ...options,
      });

      // Kirim via adapter lib/send.js (Stage 4): msgEdit adalah
      // fragmen botForwardedMessage + protocolMessage edit, jadi
      // adapter memakai jalur relay. messageId lama (id pesan target)
      // tidak lagi diteruskan: id stanza baru dibuat relay, sementara
      // protocolMessage.key.id di dalam payload tetap menunjuk target.
      await relayRich(this.#suki, jid, msgEdit, {
         store: this._store,
         additionalNodes,
         additionalAttributes: {
         	type: 'text'
         }
      });

      return msgEdit;
   }

   /**
    * Build dan kirim pesan rich. Kalau bypassDownload aktif, langsung disusul edit biar client tidak nahan render.
    *
    * @param {string} jid - JID tujuan.
    * @param {Object} [options] - Semua opsi build() juga berlaku.
    * @param {boolean} [options.bypassDownload=true] - true = kirim edit susulan.
    * @param {boolean} [options.forwarded=true] - true = tandai forward dari bot AI.
    * @param {boolean} [options.notification=false] - true = tambah sessionTransparencyMetadata.
    * @param {boolean} [options.includesUnifiedResponse=true] - true = isi unifiedResponse.data.
    * @param {boolean} [options.includesSubmessages=true] - true = sertakan submessages lama.
    * @param {boolean} [options.includeSignatureProof=true] - true = sisipkan proof Ed25519 Itsuki jika signing key tersedia.
    * @param {Array} [options.additionalNodes=[]] - Node tambahan.
    * @returns {Promise<Object>} Payload yang dikirim.
    */
   async send(jid, { bypassDownload = true, forwarded = true, notification = false, includesUnifiedResponse = true, includesSubmessages = true, includeSignatureProof = true, additionalNodes = [], ...options } = {}) {
      const buildMsg = await this.build({ forwarded, notification, includesUnifiedResponse, includesSubmessages, includeSignatureProof, ...options });

      // Kirim via adapter lib/send.js (Stage 4): buildMsg adalah
      // fragmen botForwardedMessage, jadi adapter memakai jalur relay
      // (additionalAttributes memaksa relay). Jalur relay mengembalikan
      // STRING id stanza (relayMessage) — bukan WAMessageKey — jadi id
      // dibaca lewat normalisasi sentId di bawah. (Stage 6.)
      const sent = await relayRich(this.#suki, jid, buildMsg, {
         store: this._store,
         additionalNodes,
         additionalAttributes: {
         	type: 'text'
         },
         ...options,
      });

      // Jalur relay mengembalikan string id stanza; jalur sendMessage
      // mengembalikan WAMessage. Normalisasi ke id string di sini.
      const sentId = typeof sent === 'string' ? sent : (sent?.key?.id ?? sent?.id)
      if (includesUnifiedResponse && bypassDownload) {
         await this.sendEdit(jid, sentId, { msg: buildMsg });
      }

      this._lastMessageKey = {
      	remoteJid: sent?.key?.remoteJid ?? jid,
      	fromMe: true, 
      	id: sentId
      };
      return buildMsg;
   }

   /**
    * Pecah kode jadi token berwarna buat GenAICodeUXPrimitive dan codeMetadata lama.
    * Tipe token: 0 DEFAULT, 1 KEYWORD, 2 METHOD, 3 STR, 4 NUMBER, 5 COMMENT.
    *
    * @param {string} code - Kode sumber.
    * @param {'javascript' | 'typescript' | 'python' | 'java' | 'golang' | 'c' | 'cpp' | 'php' | 'rust' | 'html' | 'css' | 'bash' | 'markdown' | 'text'} [lang='javascript'] - Bahasa. 'txt' / 'text' / 'plaintext' = tanpa highlight.
    * @returns {{ codeBlock: Array<{ codeContent: string, highlightType: 0 | 1 | 2 | 3 | 4 | 5 }>, unified_codeBlock: Array<{ content: string, type: 'DEFAULT' | 'KEYWORD' | 'METHOD' | 'STR' | 'NUMBER' | 'COMMENT' }> }}
    */
   static tokenizer(code, lang = 'javascript') {
      const keywordsMap = {
         javascript: new Set(['break', 'case', 'catch', 'continue', 'debugger', 'delete', 'do', 'else', 'finally', 'for', 'function', 'if', 'in', 'instanceof', 'new', 'return', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with', 'true', 'false', 'null', 'undefined', 'class', 'const', 'let', 'super', 'extends', 'export', 'import', 'yield', 'static', 'constructor', 'async', 'await', 'get', 'set']),
         typescript: new Set(['abstract', 'any', 'as', 'asserts', 'bigint', 'boolean', 'declare', 'enum', 'implements', 'infer', 'interface', 'is', 'keyof', 'module', 'namespace', 'never', 'readonly', 'require', 'number', 'object', 'override', 'private', 'protected', 'public', 'satisfies', 'string', 'symbol', 'type', 'unknown', 'using', 'from', 'break', 'case', 'catch', 'continue', 'do', 'else', 'finally', 'for', 'function', 'if', 'new', 'return', 'switch', 'this', 'throw', 'try', 'var', 'void', 'while', 'class', 'const', 'let', 'extends', 'import', 'export', 'async', 'await']),
         python: new Set(['False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield']),
         java: new Set(['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while']),
         golang: new Set(['break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range', 'return', 'select', 'struct', 'switch', 'type', 'var']),
         c: new Set(['auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extern', 'float', 'for', 'goto', 'if', 'int', 'long', 'register', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union', 'unsigned', 'void', 'volatile', 'while']),
         cpp: new Set(['alignas', 'alignof', 'and', 'auto', 'bool', 'break', 'case', 'catch', 'class', 'const', 'constexpr', 'continue', 'delete', 'do', 'double', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for', 'friend', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new', 'noexcept', 'nullptr', 'operator', 'private', 'protected', 'public', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'template', 'this', 'throw', 'true', 'try', 'typedef', 'typename', 'union', 'unsigned', 'using', 'virtual', 'void', 'while']),
         php: new Set(['abstract', 'and', 'array', 'as', 'break', 'callable', 'case', 'catch', 'class', 'clone', 'const', 'continue', 'declare', 'default', 'do', 'echo', 'else', 'elseif', 'empty', 'enddeclare', 'endfor', 'endforeach', 'endif', 'endswitch', 'endwhile', 'extends', 'final', 'finally', 'fn', 'for', 'foreach', 'function', 'global', 'goto', 'if', 'implements', 'include', 'include_once', 'instanceof', 'interface', 'match', 'namespace', 'new', 'null', 'or', 'private', 'protected', 'public', 'require', 'require_once', 'return', 'static', 'switch', 'throw', 'trait', 'try', 'use', 'var', 'while', 'yield']),
         rust: new Set([ 'as', 'break', 'const', 'continue', 'crate', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while']),
         html: new Set(['html', 'head', 'body', 'div', 'span', 'p', 'a', 'img', 'video', 'audio', 'script', 'style', 'link', 'meta', 'form', 'input', 'button', 'table', 'tr', 'td', 'th', 'ul', 'ol', 'li', 'section', 'article', 'header', 'footer', 'nav', 'main']),
         bash: new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function', 'in', 'select', 'until', 'break', 'continue', 'return', 'export', 'readonly', 'local', 'declare']),
         markdown: new Set(['#', '##', '###', '####', '#####', '######']),
      };

      if (!lang || lang === 'txt' || lang === 'text' || lang === 'plaintext') {
         return {
            codeBlock: [{
               codeContent: code,
               highlightType: 0,
            }],
            unified_codeBlock: [{
               content: code,
               type: 'DEFAULT',
            }],
         };
      }

      const TYPE_MAP = {
         0: 'DEFAULT',
         1: 'KEYWORD',
         2: 'METHOD',
         3: 'STR',
         4: 'NUMBER',
         5: 'COMMENT',
      };

      const keywords = keywordsMap[lang.toLowerCase()] || new Set();
      const tokens = [];

      let i = 0;

      const push = (content, type) => {
         if (!content) return;
         const last = tokens[tokens.length - 1];
         if (last && last.highlightType === type) {
            last.codeContent += content;
         } else {
            tokens.push({
               codeContent: content,
               highlightType: type,
            });
         }
      };

      const isIdentifier = (char) => {
         switch (lang.toLowerCase()) {
            case 'css':
               return /[a-zA-Z0-9_$-]/.test(char);
            case 'html':
               return /[a-zA-Z0-9_$:-]/.test(char);
            default:
               return /[a-zA-Z0-9_$]/.test(char);
         }
      };

      while (i < code.length) {
         const c = code[i];
         if (/\s/.test(c)) {
            let s = i;
            while (i < code.length && /\s/.test(code[i])) {
               i++;
            }
            push(code.slice(s, i), 0);
            continue;
         }

         if ((c === '/' && code[i + 1] === '/') || (c === '#' && ['python', 'bash'].includes(lang))) {
            let s = i;
            while (i < code.length && code[i] !== '\n') {
               i++;
            }
            push(code.slice(s, i), 5);
            continue;
         }

         if (c === '"' || c === "'" || c === '`') {
            let s = i;
            const q = c;
            i++;
            while (i < code.length) {
               if (code[i] === '\\' && i + 1 < code.length) {
                  i += 2;
               } else if (code[i] === q) {
                  i++;
                  break;
               } else {
                  i++;
               }
            }
            push(code.slice(s, i), 3);
            continue;
         }

         if (/[0-9]/.test(c)) {
            let s = i;
            while (i < code.length && /[0-9._]/.test(code[i])) {
               i++;
            }
            push(code.slice(s, i), 4);
            continue;
         }

         if (/[a-zA-Z_$]/.test(c)) {
            let s = i;
            while (i < code.length && isIdentifier(code[i])) {
               i++;
            }
            const word = code.slice(s, i);
            let type = 0;
            if (keywords.has(word)) {
               type = 1;
            } else if (lang === 'css') {
               let j = i;
               while (j < code.length && /\s/.test(code[j])) {
                  j++;
               }
               if (code[j] === ':') {
                  type = 1;
               }
            } else if (lang === 'html') {
               let p = s - 1;
               while (p >= 0 && /\s/.test(code[p])) {
                  p--;
               }
               if (code[p] === '<' || (code[p] === '/' && code[p - 1] === '<')) {
                  type = 1;
               }
            }

            if (type === 0) {
               let j = i;
               while (j < code.length && /\s/.test(code[j])) {
                  j++;
               }
               if (code[j] === '(') {
                  type = 2;
               }
            }
            
            push(word, type);
            continue;
         }
         push(c, 0);
         i++;
      }

      return {
         codeBlock: tokens,
         unified_codeBlock: tokens.map((t) => ({
            content: t.codeContent,
            type: TYPE_MAP[t.highlightType],
         })),
      };
   }

   /**
    * Ubah array 2 dimensi jadi baris tabel baru (unified_rows) dan baris tabel lama (rows).
    *
    * @param {string[][]} arr - Baris pertama = header.
    * @param {Object} [options]
    * @param {boolean} [options.hyperlink=true] - Proses [label](url) di tiap sel.
    * @param {boolean} [options.citation=true] - Proses [](url) di tiap sel.
    * @param {boolean} [options.latex=true] - Proses [expr]<url> di tiap sel.
    * @returns {{ title: string, rows: Object[], unified_rows: Object[] }}
    */
   static toTableMetadata(arr, { hyperlink = true, citation = true, latex = true } = {}) {
      if (!Array.isArray(arr) || !arr.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === 'string'))) throw new TypeError('Table must be a nested array of strings');

      const [header, ...rows] = arr;
      const maxLen = Math.max(header.length, ...rows.map((r) => r.length));
      const normalize = (r) => [...r, ...Array(maxLen - r.length).fill('')];

      const unified_rows = [{
         is_header: true,
         cells: normalize(header),
      },
      ...rows.map((r) => ({
         is_header: false,
         cells: normalize(r),
      }))].map((row) => {
         const markdown_cells = row.cells.map((cell) => {
            const extracted = extractIE(cell, {
               hyperlink,
               citation,
               latex
            });
            
            return {
               text: extracted.text,
               ...(extracted.inline_entities.length ? {
                  inline_entities: extracted.inline_entities
               } : {}),
            };
         });

         return {
            ...row,
            ...(markdown_cells.some((c) => c.inline_entities?.length) ? {
               markdown_cells
            } : {}),
         };
      });

      const rowsMeta = unified_rows.map((r) => ({
         items: r.cells,
         ...(r.is_header ? {
            isHeading: true
         } : {}),
      }));

      return {
         title: '',
         rows: rowsMeta,
         unified_rows,
      };
   }

   static generateSigningKeyPair() {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      return {
         privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
         publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      };
   }

   static createSignaturePayload({ keyId, responseId, botResponseId, unifiedResponseData }) {
      if (typeof keyId !== 'string' || !keyId) throw new TypeError('keyId is required');
      if (typeof responseId !== 'string' || !responseId) throw new TypeError('responseId is required');
      if (typeof botResponseId !== 'string' || !botResponseId) throw new TypeError('botResponseId is required');
      if (typeof unifiedResponseData !== 'string' || !unifiedResponseData) {
         throw new TypeError('unifiedResponseData is required');
      }

      const responseBytes = Buffer.from(unifiedResponseData, 'base64');
      if (!responseBytes.length) throw new TypeError('unifiedResponseData is not valid base64 data');

      return Buffer.concat([
         Buffer.from('ITSUKI_RICH_RESPONSE_V1\0', 'utf8'),
         Buffer.from(keyId, 'utf8'),
         Buffer.from('\0', 'utf8'),
         Buffer.from(responseId, 'utf8'),
         Buffer.from('\0', 'utf8'),
         Buffer.from(botResponseId, 'utf8'),
         Buffer.from('\0', 'utf8'),
         responseBytes,
      ]);
   }

   static createSignatureMetadata({ privateKey, keyId = 'itsuki-main', responseId, botResponseId, unifiedResponseData }) {
      const key = privateKey?.type === 'private' ? privateKey : crypto.createPrivateKey(privateKey);
      if (key.asymmetricKeyType !== 'ed25519') {
         throw new TypeError(`Expected an Ed25519 private key, received ${key.asymmetricKeyType || 'unknown'}`);
      }

      const payload = AIRich.createSignaturePayload({ keyId, responseId, botResponseId, unifiedResponseData });
      const signature = crypto.sign(null, payload, key);

      return {
         format: 'ITSUKI_RICH_RESPONSE_SIGNATURE',
         version: 1,
         algorithm: 'Ed25519',
         keyId,
         responseId,
         botResponseId,
         payloadSha256: crypto.createHash('sha256').update(payload).digest('hex'),
         signature: signature.toString('base64'),
      };
   }

   static verifySignature({ publicKey, signatureMetadata, unifiedResponseData }) {
      if (!signatureMetadata || signatureMetadata.format !== 'ITSUKI_RICH_RESPONSE_SIGNATURE') return false;
      if (signatureMetadata.version !== 1 || signatureMetadata.algorithm !== 'Ed25519') return false;
      if (typeof signatureMetadata.signature !== 'string') return false;

      try {
         const key = publicKey?.type === 'public' ? publicKey : crypto.createPublicKey(publicKey);
         if (key.asymmetricKeyType !== 'ed25519') return false;

         const payload = AIRich.createSignaturePayload({
            keyId: signatureMetadata.keyId,
            responseId: signatureMetadata.responseId,
            botResponseId: signatureMetadata.botResponseId,
            unifiedResponseData,
         });
         const digest = crypto.createHash('sha256').update(payload).digest('hex');
         if (digest !== signatureMetadata.payloadSha256) return false;

         return crypto.verify(null, payload, key, Buffer.from(signatureMetadata.signature, 'base64'));
      } catch {
         return false;
      }
   }

   /**
    * Bungkus signature Ed25519 milik Itsuki ke container proof WhatsApp.
    * useCase 0 sengaja dipakai sebagai nilai generik/tidak ditentukan;
    * ini bukan WA_BOT_MSG dan tidak membuat pesan dipercaya sebagai Meta AI.
    * Public key harus didistribusikan dan dipercaya secara terpisah.
    *
    * @param {Object} signatureMetadata - Hasil createSignatureMetadata().
    * @returns {{ proofs: Array<{ version: number, useCase: number, signature: string, certificateChain: string[] }> }}
    */
   static generateVerificationMetadata(signatureMetadata) {
      if (!signatureMetadata || signatureMetadata.format !== 'ITSUKI_RICH_RESPONSE_SIGNATURE') {
         throw new TypeError('A valid Itsuki signature metadata object is required');
      }
      if (signatureMetadata.version !== 1 || signatureMetadata.algorithm !== 'Ed25519') {
         throw new TypeError('Unsupported Itsuki signature format');
      }
      const signature = Buffer.from(signatureMetadata.signature, 'base64');
      if (signature.length !== 64) throw new TypeError('Ed25519 signature must be exactly 64 bytes');

      return {
         proofs: [{
            version: 1,
            useCase: 0,
            signature: signature.toString('base64'),
            certificateChain: [],
         }],
      };
   }

   /**
    * Ambil proof Itsuki dari WAMessage dan susun metadata yang dibutuhkan verifier.
    * keyId dipilih dari konfigurasi lokal penerima, bukan dipercaya dari pesan.
    *
    * @param {Object} message - WAMessage atau objek message hasil build().
    * @param {string} [keyId='itsuki-main'] - ID key yang sudah dipin penerima.
    * @returns {{ signatureMetadata: Object, unifiedResponseData: string } | null}
    */
   static extractSignatureMetadata(message, keyId = 'itsuki-main') {
      if (!message || typeof message !== 'object') return null;

      const root = message.message ?? message;
      const botMetadata = root?.messageContextInfo?.botMetadata;
      const richResponseMessage = root?.botForwardedMessage?.message?.richResponseMessage
         ?? root?.botForwardedMessage?.richResponseMessage
         ?? root?.richResponseMessage;
      const rawUnifiedResponseData = richResponseMessage?.unifiedResponse?.data;
      const unifiedResponseData = typeof rawUnifiedResponseData === 'string'
         ? rawUnifiedResponseData
         : Buffer.isBuffer(rawUnifiedResponseData) || rawUnifiedResponseData instanceof Uint8Array
            ? Buffer.from(rawUnifiedResponseData).toString('base64')
            : '';
      const proofs = botMetadata?.verificationMetadata?.proofs;

      if (!botMetadata || typeof botMetadata.botResponseId !== 'string') return null;
      if (!unifiedResponseData) return null;
      if (!Array.isArray(proofs)) return null;

      const proof = proofs.find((item) => {
         if (item?.version !== 1) return false;
         const genericUseCase = item.useCase === 0
            || item.useCase === '0'
            || item.useCase === 'UNKNOWN'
            || item.useCase === 'UNSPECIFIED'
            || item.useCase == null;
         return genericUseCase && (!Array.isArray(item.certificateChain) || item.certificateChain.length === 0);
      });
      if (!proof) return null;

      let signature;
      if (typeof proof.signature === 'string') {
         signature = proof.signature;
      } else if (Buffer.isBuffer(proof.signature) || proof.signature instanceof Uint8Array) {
         signature = Buffer.from(proof.signature).toString('base64');
      } else {
         return null;
      }

      try {
         const responseBytes = Buffer.from(unifiedResponseData, 'base64');
         if (!responseBytes.length) return null;
         const unifiedResponse = JSON.parse(responseBytes.toString('utf8'));
         if (typeof unifiedResponse?.response_id !== 'string' || !unifiedResponse.response_id) return null;

         const metadata = {
            format: 'ITSUKI_RICH_RESPONSE_SIGNATURE',
            version: 1,
            algorithm: 'Ed25519',
            keyId,
            responseId: unifiedResponse.response_id,
            botResponseId: botMetadata.botResponseId,
            signature,
         };
         const payload = AIRich.createSignaturePayload({
            keyId,
            responseId: metadata.responseId,
            botResponseId: metadata.botResponseId,
            unifiedResponseData,
         });
         metadata.payloadSha256 = crypto.createHash('sha256').update(payload).digest('hex');

         return { signatureMetadata: metadata, unifiedResponseData };
      } catch {
         return null;
      }
   }

   /**
    * Verifikasi proof Itsuki yang tertanam pada WAMessage.
    * Public key harus berasal dari konfigurasi/trust store penerima.
    *
    * @param {Object} options
    * @param {Object} options.message - WAMessage atau objek message hasil build().
    * @param {string | Buffer | crypto.KeyObject} options.publicKey - Public key Ed25519 tepercaya.
    * @param {string} [options.keyId='itsuki-main'] - ID key yang dipin penerima.
    * @returns {boolean}
    */
   static verifyMessageSignature({ message, publicKey, keyId = 'itsuki-main' }) {
      const extracted = AIRich.extractSignatureMetadata(message, keyId);
      if (!extracted) return false;
      return AIRich.verifySignature({
         publicKey,
         signatureMetadata: extracted.signatureMetadata,
         unifiedResponseData: extracted.unifiedResponseData,
      });
   }

   /**
    * Bungkus primitive ke section dengan view model layout.
    *
    * @param {'Single' | 'HScroll' | 'VStack' | 'Grid' | 'ActionRow'} name - Nama layout (jadi GenAI<name>LayoutViewModel).
    * @param {Object | Object[]} data - 1 primitive (pakai "primitive") atau array (pakai "primitives").
    * @param {Object} [extra={}] - Properti tambahan section.
    * @param {'REASONING' | 'RESPONDING'} [extra.section_type] - Jenis section.
    * @param {'COMMENTARY' | 'PRIMARY_RESPONSE'} [extra.message_group_kind] - Kelompok pesan.
    * @returns {{ view_model: Object }}
    */
   static newLayout(name, data, extra = {}) {
      return {
         ...extra,
         view_model: {
            [Array.isArray(data) ? 'primitives' : 'primitive']: data,
            __typename: `GenAI${name}LayoutViewModel`,
         },
      };
   }

   /**
    * @private
    * Bikin node internal (id + section + submessage).
    *
    * @param {string | null} id
    * @param {Object | null} section
    * @param {Object | null} submessage
    * @returns {{ id: string | null, section: Object | null, submessage: Object | null }}
    */
   _makeNode(id, section, submessage) {
      return {
         id: id ?? null,
         section: section ?? null,
         submessage: submessage ?? null
      };
   }

   /**
    * @private
    * Daftarin ID unik ke node. Throw DuplicateIdError kalau sudah dipakai.
    *
    * @param {Object} node
    * @param {string} id
    */
   _registerId(node, id) {
      if (id === undefined || id === null || id === '') return;
      if (typeof id !== 'string') {
         throw new ContentValidationError('Item id must be a string', {
            id
         });
      }
      if (this._idIndex.has(id)) {
         throw new DuplicateIdError(id);
      }
      node.id = id;
      this._idIndex.set(id, node);
   }

   /**
    * @private
    * Hapus ID node dari index.
    *
    * @param {Object} node
    */
   _unregisterId(node) {
      if (node.id && this._idIndex.get(node.id) === node) {
         this._idIndex.delete(node.id);
      }
   }

   /**
    * Cek apakah ada node dengan ID ini.
    *
    * @param {string} id
    * @returns {boolean}
    */
   hasId(id) {
      return typeof id === 'string' && this._idIndex.has(id);
   }

   /**
    * Daftar semua ID node yang terdaftar.
    *
    * @returns {string[]}
    */
   getIds() {
      return [...this._idIndex.keys()];
   }

   /**
    * Mengambil node berdasarkan ID tanpa mengubahnya.
    *
    * @param {string} id
    * @returns {{ id: string, section: Object | null, submessage: Object | null } | null}
    */
   peek(id) {
      const node = this._idIndex.get(id);
      if (!node) return null;
      return {
         id: node.id,
         section: node.section,
         submessage: node.submessage,
      };
   }

   /**
    * Kasih ID ke node yang belum punya ID, berdasarkan index-nya (mulai dari 0).
    *
    * @param {number} index
    * @param {string} id
    * @returns {this}
    */
   assignId(index, id) {
      if (!Number.isInteger(index) || index < 0 || index >= this._nodes.length) throw new InvalidTargetError(`Node index ${index} is out of range (0-${this._nodes.length - 1})`, { index });
      const node = this._nodes[index];
      if (node.id) throw new AIRichError(`Node at index ${index} already has id "${node.id}"`, 'ALREADY_HAS_ID', {
         index,
         id: node.id
      });
      this._registerId(node, id);
      return this;
   }

   /**
    * @private
    * Ambil node dari ID, throw ItemNotFoundError kalau tidak ada.
    *
    * @param {string} id
    * @returns {Object}
    */
   _getNode(id) {
      if (typeof id !== 'string' || !id) throw new ContentValidationError('Item id must be a non-empty string', { id });
      const node = this._idIndex.get(id);
      if (!node) throw new ItemNotFoundError(id, this.getIds());
      return node;
   }

   /**
    * @private
    * Parse target jadi { id, offset }.
    *
    * @param {string | [string, number]} target - 'id' atau ['id', offset].
    * @returns {{ id: string, offset: number }}
    */
   _resolveTarget(target) {
      if (Array.isArray(target)) {
         if (target.length < 1 || target.length > 2) throw new ContentValidationError('Target must be id or [id, offset]', { target });
         const [id, offset = 0] = target;
         if (typeof id !== 'string' || !id) throw new ContentValidationError('Target id must be a non-empty string', { target });
         if (!Number.isInteger(offset)) throw new ContentValidationError('Offset must be an integer', { target });
         return {
            id,
            offset
         };
      }
      if (typeof target !== 'string' || !target) throw new ContentValidationError('Target must be a non-empty id or [id, offset]', { target });
      return {
         id: target,
         offset: 0
      };
   }

   /**
    * @private
    * Mengubah target menjadi index node sebenarnya.
    *
    * @param {string | [string, number]} target - 'id' atau ['id', offset].
    * @returns {{ id: string, offset: number, baseIndex: number, index: number }}
    */
   _resolveNodeIndex(target) {
      const { id, offset } = this._resolveTarget(target);
      const node = this._getNode(id);
      
      const baseIndex = this._nodes.indexOf(node);
      if (baseIndex === -1) throw new InvalidTargetError(`Item id "${id}" is registered but not present in the node list (internal desync)`, { id });

      const index = baseIndex + offset;
      if (index < 0 || index >= this._nodes.length) throw new InvalidTargetError(`Target "${id}" with offset ${offset} resolves to index ${index}, which is out of range (0-${this._nodes.length - 1})`, { id, offset, index });

      return {
         id,
         offset,
         baseIndex,
         index
      };
   }

   /**
    * @private
    * Pastikan section berupa object (atau array object) dan tidak kosong.
    *
    * @param {Object | Object[]} section
    * @returns {Object[]}
    */
   _validateSections(section) {
      const items = Array.isArray(section) ? section : [section];
      if (!items.length) throw new ContentValidationError('At least one section is required');
      for (const item of items) {
         if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ContentValidationError('Sections must be plain objects');
      }
      return items;
   }

   /**
    * @private
    * Pastikan submessage (kalau ada) berupa object / array object.
    *
    * @param {Object | Object[] | null | undefined} submessage
    * @returns {Object[]}
    */
   _validateSubmessages(submessage) {
      if (submessage === undefined || submessage === null) { return [] }
      const items = Array.isArray(submessage) ? submessage : [submessage];
      for (const item of items) {
         if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ContentValidationError('Submessages must be plain objects');
      }
      return items;
   }

   /**
    * @private
    * Pasangin submessage dengan section (jumlahnya harus 0, 1, atau sama dengan section).
    *
    * @param {Object[]} sections
    * @param {Object[]} submessages
    * @returns {Array<Object | null>}
    */
   _pairSubmessages(sections, submessages) {
      const n = sections.length;
      const m = submessages.length;
      if (m === 0) return sections.map(() => null);
      if (m === 1) return sections.map((_, i) => (i === 0 ? submessages[0] : null));
      if (m === n) return submessages;
      throw new ContentValidationError(`Cannot pair ${m} submessage(s) with ${n} section(s): expected 0, 1, or ${n}`, {
         sectionCount: n,
         submessageCount: m
      });
   }

   /**
    * @private
    * Inti penambahan node: append, insertAt, atau replace.
    *
    * @param {Object | Object[]} section
    * @param {Object | Object[] | undefined} submessage
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   _addContent(section, submessage, { id, replace, insertAt } = {}) {
      const hasReplace = replace !== undefined && replace !== null && replace !== '';
      const hasInsertAt = insertAt !== undefined && insertAt !== null && insertAt !== '';
      if (hasReplace && hasInsertAt) throw new ContentValidationError('replace and insertAt cannot be used together');

      const sections = this._validateSections(section);
      const submessages = this._validateSubmessages(submessage);
      if (!sections.length) throw new ContentValidationError('At least one section is required');

      if (id !== undefined && id !== null && id !== '' && sections.length !== 1) throw new ContentValidationError('One id can only be assigned to one node', {
         id,
         sectionCount: sections.length
      });

      if (submessages.length && submessages.length !== sections.length && submessages.length !== 1) throw new ContentValidationError('Section and submessage count must match');

      const pairedSubmessages = sections.map((_, index) => {
         if (!submessages.length) return undefined;
         return submessages.length === 1 ? submessages[0] : submessages[index];
      });

      if (id && this._idIndex.has(id) && !(hasReplace && this._resolveTarget(replace)?.id === id)) {
         throw new DuplicateIdError(id);
      }

      const newNodes = sections.map((currentSection, index) => {
         return this._makeNode(index === 0 ? id : null, currentSection, pairedSubmessages[index]);
      });

      if (hasReplace) {
         if (newNodes.length !== 1) throw new ContentValidationError('replace only supports adding exactly one node');

         const target = this._resolveNodeIndex(replace);
         if (!target) throw new ContentValidationError('Target node could not be resolved');

         const oldNode = this._nodes[target.index];
         const newNode = newNodes[0];
         
         if (!newNode.id && oldNode?.id) {
            newNode.id = oldNode.id;
         }

         this._unregisterId(oldNode);
         this._nodes.splice(target.index, 1, newNode);

         if (newNode.id) {
            this._idIndex.set(newNode.id, newNode);
         }
         return this;
      }

      if (hasInsertAt) {
         const target = this._resolveNodeIndex(insertAt);
         if (!target) throw new ContentValidationError('Target node could not be resolved');

         const insertIndex = target.offset < 0 ? target.index : target.index + 1;
         this._nodes.splice(insertIndex, 0, ...newNodes);

         for (const node of newNodes) {
            if (node.id) {
               this._idIndex.set(node.id, node);
            }
         }
         return this;
      }

      this._nodes.push(...newNodes);
      for (const node of newNodes) {
         if (node.id) {
            this._idIndex.set(node.id, node);
         }
      }
      return this;
   }

   /**
    * Tambah section mentah (GenAIUnifiedResponseSection) tanpa submessage.
    *
    * @param {Object | Object[]} section
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addSection(section, options = {}) {
      return this._addContent(section, undefined, options);
   }

   /**
    * Tambah submessage mentah (format lama) tanpa section.
    *
    * @param {Object | Object[]} submessage
    * @param {Object} [options]
    * @param {string} [options.id] - ID unik node ini, dipakai buat replace / insertAt / delete nanti.
    * @param {string | [string, number]} [options.replace] - ID node (atau [id, offset]) yang akan diganti.
    * @param {string | [string, number]} [options.insertAt] - ID node (atau [id, offset]) tempat penyisipan. Offset negatif = sebelum node itu.
    * @returns {this}
    */
   addSubmessage(submessage, options = {}) {
      const items = this._validateSubmessages(submessage);
      if (!items.length) throw new ContentValidationError('At least one submessage is required');
      return this._addContent(undefined, items, options);
   }

   /**
    * Hapus node berdasarkan ID atau [id, offset].
    *
    * @param {string | [string, number]} target
    * @returns {this}
    */
   delete(target) {
      const { index } = this._resolveNodeIndex(target);
      const [oldNode] = this._nodes.splice(index, 1);
      this._unregisterId(oldNode);
      return this;
   }

   /**
    * @private
    * @returns {Object[]} Semua section (yang tidak null), berurutan.
    */
   get _sections() {
      return this._nodes.filter((n) => n.section !== null).map((n) => n.section);
   }

   /**
    * @private
    * @returns {Object[]} Semua submessage (yang tidak null), berurutan.
    */
   get _submessages() {
      return this._nodes.filter((n) => n.submessage !== null).map((n) => n.submessage);
   }

   /**
    * @returns {Object[]} Semua section unifiedResponse.
    */
   get sections() {
      return this._sections;
   }

   /**
    * @returns {Object[]} Semua primitive dari semua section, sudah diratakan.
    */
   get items() {
      return this._sections.flatMap((section) => {
         const vm = section?.view_model;
         if (Array.isArray(vm?.primitives)) {
            return vm.primitives;
         }
         if (vm?.primitive) {
            return [vm.primitive];
         }
         return [];
      });
   }
}

export { AIRich, Toolkit };