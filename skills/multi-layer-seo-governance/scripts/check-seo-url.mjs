#!/usr/bin/env node
/**
 * Zero-dependency crawler-perspective SEO URL checker (Node.js 18+).
 *
 * Checks per input path/URL (prefix with `--expect <status>`, e.g. `--expect 404`
 * or `--expect 503`, before a URL to validate non-200 pages without colliding
 * with query strings):
 *   1. Redirect chain: hop count (extra hops warn; `STRICT_REDIRECT_HOPS=1` fails
 *      them; 2-hop same-host HTTP->HTTPS HSTS preload upgrade passes), permanent
 *      (301/308) vs temporary (302/303/307), loop detection, and verifying
 *      redirects land directly on canonical
 *   2. Final HTTP status, response-header TTFB (ms), body size, and timeout handling
 *      (supports gzip/deflate/brotli decompression and preserves distinct headers)
 *   3. Cross-layer canonical checks: `<head>`-scoped `<link rel="canonical">`
 *      (decoding named, decimal `&#38;`, and hex `&#x26;` HTML character references;
 *      ignoring `<script>`/`<style>` payloads and stray body tags), duplicate/empty/
 *      `#fragment` canonicals, half-built placeholder detection (`undefined`, `null`,
 *      case-sensitive `NaN`, `${...}`, `[object Object]`) on `canonical` & `og:url`,
 *      HTML vs HTTP `Link` header canonical conflicts, `CANONICAL_ORIGIN` and
 *      same-host scheme leak checks (strict on canonical/`og:url`; environment-origin
 *      leak check on JSON-LD `url`), normalized verbatim self-match (preserving `,`
 *      vs `%2C` & query order), and fetching non-self canonicals to catch
 *      canonical<->redirect loops
 *   4. Indexability signals across layers: `<meta name="robots">`,
 *      `<meta name="googlebot">`, `<meta name="bingbot">`, and each distinct HTTP
 *      `X-Robots-Tag` header line (stateful `<bot>:` scoping per header line so
 *      `max-image-preview:none` and multi-directive non-search bot rules like
 *      `gptbot: nofollow, noindex` are never misread as blocking search indexing,
 *      while separate `X-Robots-Tag: noindex` headers are still caught)
 *   5. Non-200 assertions (`--expect 404`/`410`/`503`/`401`/`403`/`429`): 4xx
 *      homepage or half-built placeholder (`undefined`/`null`/`NaN`/`${...}`/
 *      `[object Object]`) `canonical`/`og:url` leak (NG), invalid JSON-LD (NG),
 *      `Organization`/`WebSite` JSON-LD (WARN: fine when site-wide layout schema),
 *      and `503`/`429` `Retry-After` or `401` `WWW-Authenticate` presence (WARN)
 *   6. `<head>` `<title>` (decoding HTML character references and ignoring inline
 *      SVG `<title>` and `<script>`/`<style>`), duplicate meta description, H1 count
 *      (excluding comments, `<template>`, `<script>`, `<style>`, and `<svg>`),
 *      JSON-LD syntax + `"null"`/`"undefined"`/`"Invalid Date"` / future
 *      `dateModified` warnings, and secondary `rel="next"` loop check (non-HTML
 *      `200` responses such as `robots.txt` or `sitemap.xml` skip HTML `<head>`/H1
 *      checks while still validating redirects, status, `X-Robots-Tag`, and HTTP
 *      `Link` canonicals)
 *
 * Output tags & exit codes:
 *   - `[OK]` / `[INFO]` / `[WARN]`: exit 0 (`[WARN]` flags avoidable crawl cost or
 *     context-dependent signals; upgradeable via `EXPECT_INDEXABLE=1` / `STRICT_REDIRECT_HOPS=1`)
 *   - `[NG]`: exit 1 (broken SEO invariant or status/canonical/origin/JSON-LD error)
 *   - Usage error or safety guardrail abort: exit 2
 *
 * Safety guardrails:
 *   - Only allows localhost / 127.* / ::1 by default.
 *   - Non-local hosts MUST be in `ALLOWED_HOSTS` (suffix `!bypass` or list in
 *     `REQUIRE_BYPASS_HOSTS` to refuse running without bypass headers).
 *   - Bypass headers are ONLY sent to hosts explicitly in `REQUIRE_BYPASS_HOSTS`
 *     (or marked `!bypass`) and are NEVER sent to `DENY_HOSTS`.
 *   - `DENY_HOSTS` always refuses listed hosts (even if in `ALLOWED_HOSTS`),
 *     unless `ALLOW_PRODUCTION_SAMPLE=<n>` (1-25) is set and the batch has at
 *     most <n> input URLs; those requests are always paced >= 1500ms apart.
 *   - Refuses crawler User-Agents (Googlebot/Bingbot/...) on non-local hosts,
 *     unless the host is in both `ALLOWED_HOSTS` and `ALLOW_CRAWLER_UA_HOSTS`
 *     (never honoured for `DENY_HOSTS`).
 *   - Non-local 403/429 (unless expected), WAF challenge headers, or
 *     `HONEYPOT_MARKER` abort the batch immediately (exit 2).
 *
 * Usage:
 *   node scripts/check-seo-url.mjs '/products/123/' --expect 404 '/products/missing' --expect 503 '/search?bad=1'
 *
 * Environment variables:
 *   BASE_URL                     Base origin (default: http://localhost:3000)
 *   ALLOWED_HOSTS                Comma-separated non-local hosts (append `!bypass` to require & send bypass header)
 *   REQUIRE_BYPASS_HOSTS         Comma-separated hosts that require & receive bypass headers
 *   DENY_HOSTS                   Comma-separated hosts always refused (e.g. production domain)
 *   ALLOW_PRODUCTION_SAMPLE      Allow a batch of up to <n> URLs (1-25) against a DENY_HOSTS target
 *   ALLOW_PRODUCTION_SINGLE_URL  Legacy alias for ALLOW_PRODUCTION_SAMPLE=1
 *   ALLOW_CRAWLER_UA_HOSTS       Comma-separated ALLOWED_HOSTS staging hosts that may receive a crawler USER_AGENT
 *   STRICT_REDIRECT_HOPS         Set to `1` to treat more than 1 redirect hop as NG instead of WARN
 *   CANONICAL_ORIGIN             Expected canonical origin (e.g. https://www.example.com)
 *   ALLOW_CROSS_ORIGIN_HREFLANG  Set to `1` to skip CANONICAL_ORIGIN check on hreflang URLs
 *   EXPECT_INDEXABLE             Set to `1` to treat noindex/none on 200 pages as NG instead of WARN
 *   BYPASS_HEADER_NAME           Bot/captcha bypass header name for staging
 *   BYPASS_HEADER_VALUE          Bot/captcha bypass header value for staging
 *   REQUEST_GAP_MS               Delay between non-local requests in ms (default: 1500)
 *   REQUEST_TIMEOUT_MS           Per-request timeout in ms (default: 15000)
 *   MAX_HOPS                     Max redirect hops to follow (default: 5)
 *   TTFB_WARN_MS                 Latency warning threshold in ms (default: 1500)
 *   MAX_BODY_WARN_BYTES          Large body warning threshold in bytes (default: 3000000)
 *   HONEYPOT_MARKER              Optional body substring triggering immediate abort
 *   CHALLENGE_HEADER_PATTERN     Optional regex matching response header names/values to abort on
 *   USER_AGENT                   Custom User-Agent header (crawler UAs need ALLOW_CRAWLER_UA_HOSTS on non-local hosts)
 *   TREAT_LOOPBACK_AS_REMOTE     Test-only: set to `1` to exercise non-local guardrails on 127.0.0.1
 */

import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

const LOCAL_HOSTS = new Set(['localhost', '::1', '0:0:0:0:0:0:0:1']);
const PERMANENT_REDIRECTS = new Set([301, 308]);
const TEMPORARY_REDIRECTS = new Set([302, 303, 307]);
const DEFAULT_CHALLENGE_HEADERS = new Set(['cf-mitigated', 'x-amzn-waf-action']);
const PARAMETERIZED_ROBOT_DIRECTIVES =
  /^(?:max-snippet|max-image-preview|max-video-preview|unavailable_after|unavailable-after)$/i;
const SEARCH_INDEXER_BOTS =
  /^(?:all|robots|googlebot|googlebot-news|googlebot-image|googlebot-video|bingbot|slurp|duckduckbot|baiduspider|yandex|yandexbot|naverbot|yeti|applebot)$/i;
const NAMED_HTML_ENTITIES = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
};
const SPOOFED_CRAWLER_UA =
  /\b(?:googlebot|adsbot-google|google-inspectiontool|googleother|storebot-google|bingbot|applebot|yandexbot|baiduspider|duckduckbot|gptbot|oai-searchbot|claudebot|perplexitybot)\b/i;

function hasHalfBuiltUrlPlaceholder(urlValue) {
  if (!urlValue) return false;
  return (
    /(?:^|\/|=)(?:undefined|null)(?:\/|$|\?|#|&)/i.test(urlValue) ||
    /(?:^|\/|=)NaN(?:\/|$|\?|#|&)/.test(urlValue) ||
    /\$\{[^}]*\}|%24%7B[^%]*%7D/i.test(urlValue) ||
    /(?:\[|%5B)object(?:\s|%20|\+)Object(?:\]|%5D)/i.test(urlValue)
  );
}

function normalizeHostname(hostname) {
  const lower = (hostname || '').trim().toLowerCase();
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
}

const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
const treatLoopbackAsRemote = process.env.TREAT_LOOPBACK_AS_REMOTE === '1';

const allowedHosts = new Set();
const requireBypassHosts = new Set(
  (process.env.REQUIRE_BYPASS_HOSTS || '')
    .split(',')
    .map(normalizeHostname)
    .filter(Boolean),
);
for (const entry of (process.env.ALLOWED_HOSTS || '').split(',')) {
  const trimmed = entry.trim().toLowerCase();
  if (!trimmed) continue;
  if (trimmed.endsWith('!bypass')) {
    const host = normalizeHostname(trimmed.slice(0, -'!bypass'.length));
    if (host) {
      allowedHosts.add(host);
      requireBypassHosts.add(host);
    }
  } else {
    allowedHosts.add(normalizeHostname(trimmed));
  }
}

const denyHosts = new Set(
  (process.env.DENY_HOSTS || '')
    .split(',')
    .map(normalizeHostname)
    .filter(Boolean),
);
const PRODUCTION_SAMPLE_CAP = 25;
const PRODUCTION_MIN_GAP_MS = 1500;
const prodSampleEnv = process.env.ALLOW_PRODUCTION_SAMPLE;
const hasProdSampleEnv = prodSampleEnv !== undefined && prodSampleEnv !== '';
const prodSampleLimit = hasProdSampleEnv
  ? Number(prodSampleEnv)
  : process.env.ALLOW_PRODUCTION_SINGLE_URL === '1'
    ? 1
    : 0;
if (
  hasProdSampleEnv &&
  (!Number.isInteger(prodSampleLimit) || prodSampleLimit < 1 || prodSampleLimit > PRODUCTION_SAMPLE_CAP)
) {
  console.error(
    `Usage error: ALLOW_PRODUCTION_SAMPLE must be an integer from 1 to ${PRODUCTION_SAMPLE_CAP} (got "${prodSampleEnv}").`,
  );
  process.exit(2);
}
const crawlerUaHosts = new Set(
  (process.env.ALLOW_CRAWLER_UA_HOSTS || '')
    .split(',')
    .map(normalizeHostname)
    .filter(Boolean),
);
const strictRedirectHops = process.env.STRICT_REDIRECT_HOPS === '1';
const expectedCanonicalOrigin = process.env.CANONICAL_ORIGIN
  ? new URL(process.env.CANONICAL_ORIGIN).origin
  : undefined;
const allowCrossOriginHreflang = process.env.ALLOW_CROSS_ORIGIN_HREFLANG === '1';
const expectIndexable = process.env.EXPECT_INDEXABLE === '1';
const bypassHeaderName = (process.env.BYPASS_HEADER_NAME || '').trim();
const bypassHeaderValue = (process.env.BYPASS_HEADER_VALUE || '').trim();
const requestGapMs = Number(process.env.REQUEST_GAP_MS ?? 1500);
const requestTimeoutMs = Number(process.env.REQUEST_TIMEOUT_MS ?? 15000);
const maxHops = Number(process.env.MAX_HOPS ?? 5);
const ttfbWarnMs = Number(process.env.TTFB_WARN_MS ?? 1500);
const maxBodyWarnBytes = Number(process.env.MAX_BODY_WARN_BYTES ?? 3_000_000);
const honeypotMarker = (process.env.HONEYPOT_MARKER || '').trim();
const challengeHeaderRegex = process.env.CHALLENGE_HEADER_PATTERN
  ? new RegExp(process.env.CHALLENGE_HEADER_PATTERN, 'i')
  : undefined;
const userAgent =
  process.env.USER_AGENT ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseCliArgs(argv) {
  const specs = [];
  let pendingExpect;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--expect') {
      const codeStr = argv[i + 1];
      if (!codeStr || !/^\d{3}$/.test(codeStr)) {
        throw new Error('Invalid --expect value; expected a 3-digit HTTP status code (e.g. --expect 404).');
      }
      pendingExpect = Number(codeStr);
      i += 1;
      continue;
    }
    if (arg.startsWith('--expect=')) {
      const codeStr = arg.slice('--expect='.length);
      if (!/^\d{3}$/.test(codeStr)) {
        throw new Error(`Invalid ${arg}; expected a 3-digit HTTP status code (e.g. --expect=404).`);
      }
      pendingExpect = Number(codeStr);
      continue;
    }
    specs.push({ target: arg, expectedStatus: pendingExpect ?? 200 });
    pendingExpect = undefined;
  }
  if (pendingExpect !== undefined) {
    throw new Error(`--expect ${pendingExpect} must be followed by a path or URL.`);
  }
  return specs;
}

let inputSpecs;
try {
  inputSpecs = parseCliArgs(process.argv.slice(2));
} catch (error) {
  console.error(`Usage error: ${error.message}`);
  process.exit(2);
}

if (inputSpecs.length === 0) {
  console.error('Usage: node scripts/check-seo-url.mjs [--expect <status>] <path-or-url> [...]');
  process.exit(2);
}

function isLoopbackHost(hostname) {
  const host = normalizeHostname(hostname);
  return LOCAL_HOSTS.has(host) || /^127\.\d+\.\d+\.\d+$/.test(host);
}

function isLocalHost(hostname) {
  if (treatLoopbackAsRemote) return false;
  return isLoopbackHost(hostname);
}

function shouldSendBypassHeader(hostname) {
  const host = normalizeHostname(hostname);
  if (isLocalHost(host)) return false;
  if (denyHosts.has(host)) return false;
  return requireBypassHosts.has(host) && Boolean(bypassHeaderName && bypassHeaderValue);
}

function assertAllowed(url) {
  const host = normalizeHostname(url.hostname);
  if (isLocalHost(host)) return;

  if (SPOOFED_CRAWLER_UA.test(userAgent)) {
    const crawlerUaOptedIn = crawlerUaHosts.has(host) && allowedHosts.has(host) && !denyHosts.has(host);
    if (!crawlerUaOptedIn) {
      throw new Error(
        `Refusing spoofed crawler User-Agent ("${userAgent}") against non-local host "${url.origin}". Common WAFs verify reverse DNS and may block your IP. To test UA-dependent behavior on a staging host you control, list it in both ALLOWED_HOSTS and ALLOW_CRAWLER_UA_HOSTS (never honoured for DENY_HOSTS).`,
      );
    }
  }

  if (denyHosts.has(host)) {
    if (prodSampleLimit === 0 || inputSpecs.length > prodSampleLimit) {
      throw new Error(
        `Refusing denied/production host "${url.origin}". Unapproved or oversized batches against denied hosts are blocked (for a small user-approved sample, pass at most <n> URLs with ALLOW_PRODUCTION_SAMPLE=<n>, max ${PRODUCTION_SAMPLE_CAP}).`,
      );
    }
    return;
  }

  if (!allowedHosts.has(host)) {
    throw new Error(
      `Refusing unallowlisted host "${url.origin}". Set ALLOWED_HOSTS="${host}" (or "${host}!bypass") to explicitly allow staging checks.`,
    );
  }

  if (requireBypassHosts.has(host) && (!bypassHeaderName || !bypassHeaderValue)) {
    throw new Error(
      `Host "${host}" requires a bypass header. Set both BYPASS_HEADER_NAME and BYPASS_HEADER_VALUE before running.`,
    );
  }
  if (bypassHeaderName && !bypassHeaderValue) {
    throw new Error(`BYPASS_HEADER_NAME="${bypassHeaderName}" is set without BYPASS_HEADER_VALUE.`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let requestCount = 0;

function detectChallengeHeader(headerPairs) {
  for (const [k, v] of headerPairs) {
    if (DEFAULT_CHALLENGE_HEADERS.has(k) && v) return `${k}: ${v}`;
  }
  if (challengeHeaderRegex) {
    for (const [k, v] of headerPairs) {
      if (challengeHeaderRegex.test(`${k}: ${v}`)) return `${k}: ${v}`;
    }
  }
  return undefined;
}

function decodeResponseBody(rawBuf, contentEncoding) {
  if (rawBuf.length === 0 || !contentEncoding) return rawBuf;
  const encodings = contentEncoding
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e && e !== 'identity')
    .reverse();
  let buf = rawBuf;
  for (const enc of encodings) {
    if (enc === 'gzip' || enc === 'x-gzip') {
      buf = zlib.gunzipSync(buf);
    } else if (enc === 'br') {
      buf = zlib.brotliDecompressSync(buf);
    } else if (enc === 'deflate') {
      try {
        buf = zlib.inflateSync(buf);
      } catch {
        buf = zlib.inflateRawSync(buf);
      }
    }
  }
  return buf;
}

/**
 * Use node:http / node:https directly so `res.rawHeaders` preserves distinct
 * `X-Robots-Tag` and `Link` header lines instead of collapsing them with `, `.
 */
function sendHttpGet(url, requestHeaders, timeoutMs) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.reject(new Error(`Unsupported URL protocol "${url.protocol}" in "${url.href}".`));
  }
  const startedAt = Date.now();
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let activeRes;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };
    const req = transport.request(
      url,
      {
        method: 'GET',
        headers: { 'accept-encoding': 'gzip, deflate, br', ...requestHeaders },
      },
      (res) => {
        activeRes = res;
        const ttfbMs = Date.now() - startedAt;
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          try {
            const headerPairs = [];
            for (let i = 0; i < res.rawHeaders.length; i += 2) {
              headerPairs.push([res.rawHeaders[i].toLowerCase(), res.rawHeaders[i + 1]]);
            }
            const firstHeader = (name) => headerPairs.find(([k]) => k === name)?.[1] ?? null;
            const allHeaders = (name) => headerPairs.filter(([k]) => k === name).map(([, v]) => v);
            const decodedBuf = decodeResponseBody(Buffer.concat(chunks), firstHeader('content-encoding'));
            done(resolve, {
              timedOut: false,
              status: res.statusCode ?? 0,
              ttfbMs,
              bodyBytes: decodedBuf.byteLength,
              headerPairs,
              contentType: firstHeader('content-type'),
              location: firstHeader('location'),
              xRobotsTags: allHeaders('x-robots-tag'),
              retryAfter: firstHeader('retry-after'),
              wwwAuthenticate: firstHeader('www-authenticate'),
              linkHeaders: allHeaders('link'),
              body: decodedBuf.toString('utf8'),
            });
          } catch (err) {
            done(reject, err);
          }
        });
        res.on('error', (err) => {
          if (timedOut) {
            done(resolve, { timedOut: true, ttfbMs: Date.now() - startedAt });
          } else {
            done(reject, err);
          }
        });
        res.on('close', () => {
          if (!settled) {
            if (timedOut) {
              done(resolve, { timedOut: true, ttfbMs: Date.now() - startedAt });
            } else {
              done(reject, new Error('Response stream closed prematurely before completion.'));
            }
          }
        });
      },
    );
    const timer = setTimeout(() => {
      timedOut = true;
      activeRes?.destroy();
      req.destroy();
      done(resolve, { timedOut: true, ttfbMs: Date.now() - startedAt });
    }, timeoutMs);
    req.on('error', (err) => {
      if (timedOut) {
        done(resolve, { timedOut: true, ttfbMs: Date.now() - startedAt });
      } else {
        done(reject, err);
      }
    });
    req.end();
  });
}

async function fetchOnce(url, expectedStatus = 200) {
  assertAllowed(url);
  if (requestCount > 0 && !isLocalHost(url.hostname)) {
    // Production (DENY_HOSTS) samples are always paced, whatever REQUEST_GAP_MS says.
    const gapMs = denyHosts.has(normalizeHostname(url.hostname))
      ? Math.max(requestGapMs, PRODUCTION_MIN_GAP_MS)
      : requestGapMs;
    if (gapMs > 0) await sleep(gapMs);
  }
  requestCount += 1;

  const headers = { 'user-agent': userAgent };
  if (shouldSendBypassHeader(url.hostname)) {
    headers[bypassHeaderName] = bypassHeaderValue;
  }

  const res = await sendHttpGet(url, headers, requestTimeoutMs);
  if (res.timedOut) {
    return res;
  }

  if (honeypotMarker && res.body.includes(honeypotMarker)) {
    throw new Error('Detected honeypot marker in response — aborting batch immediately; do not retry.');
  }

  if (!isLocalHost(url.hostname)) {
    const challengeHit = detectChallengeHeader(res.headerPairs);
    if (challengeHit) {
      throw new Error(`Detected WAF/bot challenge header (${challengeHit}) — aborting batch immediately.`);
    }
    if ((res.status === 403 || res.status === 429) && res.status !== expectedStatus) {
      throw new Error(
        `Received HTTP ${res.status} from non-local host "${url.origin}" — aborting batch to avoid escalating WAF/IP blocks.`,
      );
    }
  }

  return res;
}

/**
 * Decode named (`&amp;`, `&quot;`, `&apos;`, `&lt;`, `&gt;`), decimal (`&#38;`),
 * and hex (`&#x26;`) HTML character references in a single pass so templates
 * emitting numeric entities (e.g. Go `html/template`, .NET `HtmlEncode`) never
 * leave literal `#` characters in URLs or double-unescape `&amp;#38;`.
 */
function decodeHtml(value) {
  return value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));/gi, (match, dec, hex, named) => {
    if (dec !== undefined || hex !== undefined) {
      const codePoint = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
      if (
        !Number.isSafeInteger(codePoint) ||
        codePoint <= 0 ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return '\uFFFD';
      }
      return String.fromCodePoint(codePoint);
    }
    return NAMED_HTML_ENTITIES[named.toLowerCase()] ?? match;
  });
}

function extractAttr(tag, name) {
  const regex = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\\`]+))`, 'i');
  const match = tag.match(regex);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  return raw === undefined ? undefined : decodeHtml(raw);
}

/**
 * Extract the <head> section so body elements (e.g. inline SVG <title> or stray
 * <link rel="canonical">) are not treated as document head metadata.
 * Falls back to content before <body> when the optional <head> tag is omitted.
 */
function extractHeadSection(htmlWithoutComments) {
  const headMatch = htmlWithoutComments.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  if (headMatch) return headMatch[1];
  const bodyIndex = htmlWithoutComments.search(/<body\b/i);
  return bodyIndex >= 0 ? htmlWithoutComments.slice(0, bodyIndex) : htmlWithoutComments;
}

function parseLinkHeaderCanonicals(linkHeaders) {
  const headerList = Array.isArray(linkHeaders) ? linkHeaders : linkHeaders ? [linkHeaders] : [];
  const results = [];
  const pattern = /<([^>]+)>([^,]*)/g;
  for (const linkHeader of headerList) {
    for (const match of linkHeader.matchAll(pattern)) {
      const href = match[1].trim();
      const params = match[2] || '';
      if (/;\s*rel\s*=\s*(?:"[^"]*\bcanonical\b[^"]*"|'[^']*\bcanonical\b[^']*'|canonical\b)/i.test(params)) {
        results.push(href);
      }
    }
  }
  return results;
}

/**
 * Parse robots directives cleanly by comma so parameterized directives such as
 * `max-image-preview:none` are NEVER confused with standalone `none` (= noindex, nofollow).
 * For a single HTTP `X-Robots-Tag` header line, `<bot>:` scopes subsequent comma-separated
 * directives on that line (e.g. `gptbot: nofollow, noindex` stays scoped to `gptbot`) until
 * another `<bot>:` prefix appears, while preserving parameterized directives.
 */
function hasBlockingRobotDirective(rawValue, isHttpHeader = false) {
  if (!rawValue) return false;
  let activeBot;
  for (const rawPart of rawValue.split(',')) {
    let directive = rawPart.trim();
    if (!directive) continue;
    if (isHttpHeader) {
      const colonMatch = directive.match(/^([a-z0-9_-]+)\s*:\s*(.+)$/i);
      if (colonMatch && !PARAMETERIZED_ROBOT_DIRECTIVES.test(colonMatch[1])) {
        activeBot = colonMatch[1];
        directive = colonMatch[2].trim();
      }
      if (activeBot !== undefined && !SEARCH_INDEXER_BOTS.test(activeBot)) {
        continue;
      }
    }
    const normalized = directive.toLowerCase();
    if (normalized === 'noindex' || normalized === 'none') {
      return true;
    }
  }
  return false;
}

function inspectJsonLdNode(node, findings, path = '$') {
  if (Array.isArray(node)) {
    node.forEach((item, idx) => inspectJsonLdNode(item, findings, `${path}[${idx}]`));
    return;
  }
  if (!node || typeof node !== 'object') return;

  if (typeof node['@type'] === 'string') {
    findings.types.add(node['@type']);
  } else if (Array.isArray(node['@type'])) {
    for (const t of node['@type']) {
      if (typeof t === 'string') findings.types.add(t);
    }
  }

  for (const [key, value] of Object.entries(node)) {
    const fieldPath = `${path}.${key}`;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (/^(?:null|undefined|invalid date)$/i.test(trimmed)) {
        findings.suspiciousValues.push(`${fieldPath}="${trimmed}"`);
      }
      if (key === 'dateModified' && trimmed) {
        const parsedMs = Date.parse(trimmed);
        if (!Number.isNaN(parsedMs) && parsedMs > Date.now() + 86_400_000) {
          findings.futureDates.push(`${fieldPath}="${trimmed}"`);
        }
      }
      if (key === 'url' && /^https?:\/\//i.test(trimmed)) {
        findings.urls.push({ fieldPath, url: trimmed });
      }
    } else if (value && typeof value === 'object') {
      inspectJsonLdNode(value, findings, fieldPath);
    }
  }
}

function parseHeadSignals(html) {
  const htmlWithoutComments = html.replace(/<!--[\s\S]*?-->/g, '');

  // Extract JSON-LD blocks first (valid in both <head> and <body>) before stripping <script> tags
  const ldJsonBlocks = [
    ...htmlWithoutComments.matchAll(
      /<script\b[^>]*type\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi,
    ),
  ];
  const ldJsonErrors = [];
  const ldJsonFindings = { types: new Set(), suspiciousValues: [], futureDates: [], urls: [] };
  ldJsonBlocks.forEach(([, raw], index) => {
    const content = raw.trim();
    if (!content) return;
    try {
      const parsed = JSON.parse(content);
      inspectJsonLdNode(parsed, ldJsonFindings, `block#${index + 1}`);
    } catch (error) {
      ldJsonErrors.push(`block #${index + 1}: ${error.message}`);
    }
  });

  // Strip <script> and <style> so serialized SSR payloads (__NEXT_DATA__, __NUXT__)
  // or inline JS/CSS strings never pollute <head> tag extraction or <h1> counts.
  const htmlWithoutScriptsOrStyles = htmlWithoutComments
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const headHtml = extractHeadSection(htmlWithoutScriptsOrStyles);
  const htmlForH1 = htmlWithoutScriptsOrStyles
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, '')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '');

  const titleMatches = [...headHtml.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)];
  const titles = titleMatches.map((m) => decodeHtml(m[1]).replace(/\s+/g, ' ').trim());

  const linkTags = [...headHtml.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => tag);
  const hrefsOfRel = (rel) =>
    linkTags
      .filter((item) => extractAttr(item, 'rel')?.toLowerCase().split(/\s+/).includes(rel))
      .map((item) => extractAttr(item, 'href'))
      .filter((href) => href !== undefined);

  const canonicals = hrefsOfRel('canonical');
  const nextLinks = hrefsOfRel('next');
  const hreflangs = linkTags
    .filter(
      (item) =>
        extractAttr(item, 'rel')?.toLowerCase().split(/\s+/).includes('alternate') && extractAttr(item, 'hreflang'),
    )
    .map((item) => ({ hreflang: extractAttr(item, 'hreflang'), href: extractAttr(item, 'href') }));

  const metaTags = [...headHtml.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => tag);
  const descriptions = metaTags
    .filter((item) => extractAttr(item, 'name')?.toLowerCase() === 'description')
    .map((item) => extractAttr(item, 'content'));

  const robotsMetas = [];
  for (const tag of metaTags) {
    const name = extractAttr(tag, 'name')?.toLowerCase();
    if (name === 'robots' || name === 'googlebot' || name === 'bingbot') {
      const content = extractAttr(tag, 'content');
      if (content !== undefined) robotsMetas.push({ name, content });
    }
  }

  const ogUrls = metaTags
    .filter((item) => extractAttr(item, 'property')?.toLowerCase() === 'og:url')
    .map((item) => extractAttr(item, 'content'))
    .filter(Boolean);

  const h1Count = (htmlForH1.match(/<h1\b/gi) ?? []).length;

  return {
    titles,
    descriptions,
    canonicals,
    next: nextLinks[0],
    hreflangs,
    robotsMetas,
    ogUrls,
    h1Count,
    ldJsonCount: ldJsonBlocks.length,
    ldJsonErrors,
    ldJsonFindings,
  };
}

async function followRedirects(startUrl, expectedStatus) {
  const hops = [];
  let currentUrl = startUrl;
  for (let i = 0; i <= maxHops; i += 1) {
    const res = await fetchOnce(currentUrl, expectedStatus);
    if (res.timedOut) {
      return { hops, finalUrl: currentUrl, timedOut: true, ttfbMs: res.ttfbMs };
    }
    if (res.status < 300 || res.status >= 400 || !res.location) {
      return { hops, finalUrl: currentUrl, exceededMaxHops: false, ...res };
    }
    if (i === maxHops) {
      return { hops, finalUrl: currentUrl, exceededMaxHops: true, ...res };
    }
    const nextUrl = new URL(res.location, currentUrl);
    hops.push({ status: res.status, from: currentUrl.href, to: nextUrl.href, ttfbMs: res.ttfbMs });
    currentUrl = nextUrl;
  }
  return { hops, finalUrl: currentUrl, exceededMaxHops: true, timedOut: false, status: 0, body: '' };
}

/**
 * HSTS preload requires upgrading `http://host/path` to `https://host/path` on the
 * exact same host before redirecting to the canonical host/path (2 hops total).
 */
function isHstsTwoHopUpgrade(hops) {
  if (hops.length !== 2) return false;
  try {
    const firstFrom = new URL(hops[0].from);
    const firstTo = new URL(hops[0].to);
    return (
      firstFrom.protocol === 'http:' &&
      firstTo.protocol === 'https:' &&
      normalizeHostname(firstFrom.hostname) === normalizeHostname(firstTo.hostname) &&
      firstFrom.pathname === firstTo.pathname &&
      firstFrom.search === firstTo.search
    );
  } catch {
    return false;
  }
}

/**
 * Rebase a URL onto the tested origin while preserving pathname + search after
 * WHATWG URL normalization (preserving `,` vs `%2C` and query parameter order).
 * Returns `undefined` when `href` is not a valid URL so malformed page markup
 * reports `[NG]` instead of crashing the batch.
 */
function rebaseToTestedOrigin(href, testedBase) {
  try {
    const parsed = new URL(href, testedBase);
    return new URL(`${parsed.pathname}${parsed.search}`, testedBase);
  } catch {
    return undefined;
  }
}

let hasProblem = false;
const report = (ok, message) => {
  if (!ok) hasProblem = true;
  console.log(`  [${ok ? 'OK' : 'NG'}] ${message}`);
};
const warn = (message) => {
  console.log(`  [WARN] ${message}`);
};

function checkStrictOriginMatch(label, href, base) {
  if (!expectedCanonicalOrigin || !href) return;
  try {
    const parsed = new URL(href, base);
    if (parsed.origin !== expectedCanonicalOrigin) {
      report(false, `${label} origin mismatch: got "${parsed.origin}", expected "${expectedCanonicalOrigin}" (${href})`);
    }
  } catch {
    report(false, `${label} is not a valid URL: "${href}"`);
  }
}

/**
 * For JSON-LD `url` fields, legitimate external origins (e.g., partner websites,
 * image CDNs) are normal. Only flag non-production environment origin leaks
 * (tested host, loopback, or hosts in ALLOWED_HOSTS that differ from CANONICAL_ORIGIN).
 */
function checkJsonLdEnvironmentOriginLeak(label, href, testedUrl) {
  if (!expectedCanonicalOrigin || !href) return;
  try {
    const parsed = new URL(href, testedUrl);
    if (parsed.origin === expectedCanonicalOrigin) return;
    const host = normalizeHostname(parsed.hostname);
    const isEnvHost =
      host === normalizeHostname(testedUrl.hostname) || isLoopbackHost(host) || allowedHosts.has(host);
    if (isEnvHost) {
      report(
        false,
        `${label} leaks non-production origin "${parsed.origin}" (expected "${expectedCanonicalOrigin}"): ${href}`,
      );
    }
  } catch {
    // ignore non-URL values
  }
}

async function checkUrl({ target, expectedStatus }) {
  const startUrl = new URL(target, baseUrl);
  const labelSuffix = expectedStatus !== 200 ? ` (expect HTTP ${expectedStatus})` : '';
  console.log(`\n=== ${startUrl.href}${labelSuffix} ===`);

  const page = await followRedirects(startUrl, expectedStatus);
  for (const hop of page.hops) {
    console.log(`  -> ${hop.status} ${hop.to} (${hop.ttfbMs}ms)`);
  }

  if (page.timedOut) {
    report(false, `request timed out after ${requestTimeoutMs}ms`);
    return;
  }
  if (page.exceededMaxHops) {
    report(false, `exceeded max redirects (${maxHops}) — possible redirect loop`);
    return;
  }

  const hstsTwoHop = isHstsTwoHopUpgrade(page.hops);
  if (hstsTwoHop) {
    report(true, 'redirect hops: 2 (same-host HTTP->HTTPS HSTS upgrade + canonical hop)');
  } else if (page.hops.length <= 1 || strictRedirectHops) {
    report(page.hops.length <= 1, `redirect hops: ${page.hops.length}`);
  } else {
    // Extra hops cost crawl budget but do not break indexing (crawlers follow several).
    warn(`redirect hops: ${page.hops.length} (avoidable extra hop; set STRICT_REDIRECT_HOPS=1 to fail)`);
  }
  const tempHops = page.hops.filter((hop) => TEMPORARY_REDIRECTS.has(hop.status));
  if (tempHops.length > 0) {
    warn(
      `redirect chain contains temporary status (${tempHops.map((h) => h.status).join(', ')}); prefer 301/308 for canonicalization`,
    );
  } else if (page.hops.some((hop) => !PERMANENT_REDIRECTS.has(hop.status))) {
    warn('redirect chain contains non-301/308 status');
  }

  report(page.status === expectedStatus, `final HTTP status: ${page.status} (expected ${expectedStatus}, ${page.ttfbMs}ms)`);
  if (page.ttfbMs > ttfbWarnMs) {
    warn(`slow SSR TTFB: ${page.ttfbMs}ms (> ${ttfbWarnMs}ms threshold)`);
  }
  if (page.bodyBytes > maxBodyWarnBytes) {
    warn(
      `large HTML body: ${(page.bodyBytes / 1_000_000).toFixed(2)} MB (> ${(maxBodyWarnBytes / 1_000_000).toFixed(2)} MB threshold)`,
    );
  }

  const nonHtmlMediaType = (() => {
    if (!page.contentType) return null;
    const mediaType = page.contentType.split(';')[0].trim().toLowerCase();
    if (!mediaType || mediaType === 'text/html' || mediaType === 'application/xhtml+xml') return null;
    return mediaType;
  })();

  const head = nonHtmlMediaType
    ? {
        titles: [],
        descriptions: [],
        canonicals: [],
        next: undefined,
        hreflangs: [],
        robotsMetas: [],
        ogUrls: [],
        h1Count: 0,
        ldJsonCount: 0,
        ldJsonErrors: [],
        ldJsonFindings: { types: new Set(), suspiciousValues: [], futureDates: [], urls: [] },
      }
    : parseHeadSignals(page.body || '');

  // Aggregate all indexability signals across HTML meta (robots + googlebot + bingbot) and distinct HTTP X-Robots-Tag headers
  const robotEntries = [
    ...head.robotsMetas.map((m) => ({
      label: `<meta name="${m.name}">=${m.content}`,
      blocking: hasBlockingRobotDirective(m.content, false),
    })),
    ...(page.xRobotsTags || []).map((hdr) => ({
      label: `X-Robots-Tag=${hdr}`,
      blocking: hasBlockingRobotDirective(hdr, true),
    })),
  ];
  const blockingSignals = robotEntries.filter((e) => e.blocking).map((e) => e.label);

  // Non-200 dedicated validation paths (401 / 403 / 429 / 4xx / 503)
  if (expectedStatus === 503) {
    if (page.status !== expectedStatus) return;
    if (page.retryAfter) {
      report(true, `503 Retry-After header: ${page.retryAfter}`);
    } else {
      warn('503 response has no Retry-After header (optional per RFC 9110, recommended for crawlers)');
    }
    return;
  }
  if (expectedStatus === 401) {
    if (page.status !== expectedStatus) return;
    if (page.wwwAuthenticate) {
      report(true, `401 WWW-Authenticate header: ${page.wwwAuthenticate}`);
    } else {
      warn('401 response has no WWW-Authenticate header');
    }
    return;
  }
  if (expectedStatus === 403) {
    return;
  }
  if (expectedStatus === 429) {
    if (page.status !== expectedStatus) return;
    if (page.retryAfter) {
      report(true, `429 Retry-After header: ${page.retryAfter}`);
    } else {
      warn('429 response has no Retry-After header');
    }
    return;
  }
  if (expectedStatus >= 400 && expectedStatus < 500) {
    if (page.status !== expectedStatus) return;
    if (blockingSignals.length === 0) {
      // Informational: crawlers already drop 4xx content; noindex only guards a future 200 regression.
      console.log('  [INFO] 4xx page has no noindex/none directive (optional safeguard against soft-404 regressions)');
    } else {
      report(true, `4xx indexability guard present (${blockingSignals.join('; ')})`);
    }
    const isTestedHomepage = page.finalUrl.pathname === '/' && !page.finalUrl.search;
    const all4xxCanonicals = [...head.canonicals, ...parseLinkHeaderCanonicals(page.linkHeaders)];
    for (const canon of all4xxCanonicals) {
      if (hasHalfBuiltUrlPlaceholder(canon)) {
        report(false, `4xx page leaks half-built placeholder canonical (${canon})`);
      }
      if (!isTestedHomepage) {
        try {
          const parsed = new URL(canon, page.finalUrl);
          if (parsed.pathname === '/' && !parsed.search) {
            report(false, `4xx page leaks homepage canonical (${canon})`);
          }
        } catch {
          report(false, `4xx page has invalid canonical URL (${canon})`);
        }
      }
    }
    for (const ogUrl of head.ogUrls) {
      if (hasHalfBuiltUrlPlaceholder(ogUrl)) {
        report(false, `4xx page leaks half-built placeholder og:url (${ogUrl})`);
      }
      if (!isTestedHomepage) {
        try {
          const parsed = new URL(ogUrl, page.finalUrl);
          if (parsed.pathname === '/' && !parsed.search) {
            report(false, `4xx page leaks homepage og:url (${ogUrl})`);
          }
        } catch {
          // ignore invalid og:url
        }
      }
    }
    if (head.ldJsonErrors.length > 0) {
      report(false, `invalid JSON-LD on 4xx page (${head.ldJsonErrors.join('; ')})`);
    }
    const leakedTypes = [...head.ldJsonFindings.types].filter((t) => t === 'Organization' || t === 'WebSite');
    if (leakedTypes.length > 0) {
      warn(
        `4xx page carries ${leakedTypes.join(', ')} JSON-LD (fine for site-wide layout schema; fix if it is homepage or entity fallback data)`,
      );
    }
    return;
  }

  if (page.status !== 200) return;

  // 200 OK checks
  if (nonHtmlMediaType) {
    console.log(`  [INFO] non-HTML response (${nonHtmlMediaType}); skipped HTML <head>/H1 checks`);
    console.log(`  robots: ${robotEntries.length > 0 ? robotEntries.map((e) => e.label).join(' | ') : '(none)'}`);
    if (blockingSignals.length > 0) {
      const msg = `index-blocking directive on 200 response (${blockingSignals.join('; ')})`;
      if (expectIndexable) {
        report(false, msg);
      } else {
        warn(msg);
      }
    }
  } else {
    if (head.titles.length === 0 || !head.titles[0]) {
      report(false, 'title: (missing)');
    } else if (head.titles.length > 1) {
      report(false, `duplicate <title> tags found (${head.titles.length})`);
    } else {
      report(true, `title: ${head.titles[0]}`);
    }

    if (head.descriptions.length > 1) {
      report(false, `duplicate <meta name="description"> tags found (${head.descriptions.length})`);
    }

    console.log(
      `  robots: ${robotEntries.length > 0 ? robotEntries.map((e) => e.label).join(' | ') : '(none)'} | H1: ${head.h1Count} | hreflang: ${head.hreflangs.length} | JSON-LD: ${head.ldJsonCount}`,
    );

    if (blockingSignals.length > 0) {
      const msg = `index-blocking directive on 200 page (${blockingSignals.join('; ')})`;
      if (expectIndexable) {
        report(false, msg);
      } else {
        warn(msg);
      }
    }

    if (head.h1Count !== 1) {
      warn(`expected exactly 1 H1 (excluding comments/templates), found ${head.h1Count}`);
    }

    if (head.ldJsonErrors.length > 0) {
      report(false, `invalid JSON-LD (${head.ldJsonErrors.join('; ')})`);
    } else if (head.ldJsonCount > 0) {
      report(true, `all ${head.ldJsonCount} JSON-LD block(s) valid JSON`);
    }
    for (const badVal of head.ldJsonFindings.suspiciousValues) {
      warn(`JSON-LD suspicious placeholder value: ${badVal}`);
    }
    for (const futureDate of head.ldJsonFindings.futureDates) {
      warn(`JSON-LD future dateModified: ${futureDate}`);
    }
  }

  // Canonical checks (<head> HTML + HTTP Link header)
  const linkHeaderCanonicals = parseLinkHeaderCanonicals(page.linkHeaders);
  if (head.canonicals.length > 1) {
    report(
      false,
      `duplicate HTML <link rel="canonical"> tags (${head.canonicals.length}): ${head.canonicals.join(', ')}`,
    );
  }
  if (linkHeaderCanonicals.length > 1) {
    report(false, `duplicate HTTP Link canonical headers (${linkHeaderCanonicals.length})`);
  }

  const htmlCanonical = head.canonicals[0];
  const headerCanonical = linkHeaderCanonicals[0];
  let parsedHtmlCanonical;
  let parsedHeaderCanonical;
  if (htmlCanonical !== undefined) {
    if (!htmlCanonical.trim()) {
      report(false, 'HTML <link rel="canonical"> has an empty href');
    } else {
      try {
        parsedHtmlCanonical = new URL(htmlCanonical, page.finalUrl);
      } catch {
        report(false, `canonical is not a valid URL: "${htmlCanonical}"`);
      }
    }
  }
  if (headerCanonical !== undefined) {
    if (!headerCanonical.trim()) {
      report(false, 'HTTP Link canonical has an empty href');
    } else {
      try {
        parsedHeaderCanonical = new URL(headerCanonical, page.finalUrl);
      } catch {
        report(false, `HTTP Link canonical is not a valid URL: "${headerCanonical}"`);
      }
    }
  }
  if (parsedHtmlCanonical && parsedHeaderCanonical) {
    if (parsedHtmlCanonical.href !== parsedHeaderCanonical.href) {
      report(false, `conflicting canonicals: HTML "${htmlCanonical}" vs HTTP Link header "${headerCanonical}"`);
    } else {
      warn('canonical declared in both HTML and HTTP Link header (prefer a single source)');
    }
  }

  for (const ogUrl of head.ogUrls) {
    if (hasHalfBuiltUrlPlaceholder(ogUrl)) {
      report(false, `og:url contains half-built placeholder value (${ogUrl})`);
    }
  }

  // Origin leakage checks when CANONICAL_ORIGIN is configured
  if (expectedCanonicalOrigin) {
    for (const ogUrl of head.ogUrls) checkStrictOriginMatch('og:url', ogUrl, page.finalUrl);
    for (const item of head.ldJsonFindings.urls) {
      checkJsonLdEnvironmentOriginLeak(`JSON-LD ${item.fieldPath}`, item.url, page.finalUrl);
    }
    if (!allowCrossOriginHreflang) {
      for (const hl of head.hreflangs) checkStrictOriginMatch(`hreflang(${hl.hreflang})`, hl.href, page.finalUrl);
    }
  }

  const effectiveCanonical = htmlCanonical ?? headerCanonical;
  if (effectiveCanonical === undefined) {
    if (!nonHtmlMediaType) {
      console.log('  canonical: (none)');
    }
    return;
  }

  console.log(`  canonical: ${effectiveCanonical}`);
  const parsedCanonical = parsedHtmlCanonical ?? parsedHeaderCanonical;
  if (!parsedCanonical) {
    return;
  }

  let hasCanonicalOriginOrFragmentError = false;
  let hasCanonicalPlaceholderError = false;
  if (parsedCanonical.hash) {
    hasCanonicalOriginOrFragmentError = true;
    report(false, `canonical must not contain a URL fragment ("${parsedCanonical.hash}" in ${effectiveCanonical})`);
  }
  if (hasHalfBuiltUrlPlaceholder(effectiveCanonical)) {
    hasCanonicalOriginOrFragmentError = true;
    hasCanonicalPlaceholderError = true;
    report(false, `canonical contains half-built placeholder value (${effectiveCanonical})`);
  }

  if (expectedCanonicalOrigin) {
    if (parsedCanonical.origin !== expectedCanonicalOrigin) {
      hasCanonicalOriginOrFragmentError = true;
      report(
        false,
        `canonical origin mismatch: got "${parsedCanonical.origin}", expected "${expectedCanonicalOrigin}" (${effectiveCanonical})`,
      );
    }
  } else if (parsedCanonical.origin !== page.finalUrl.origin) {
    const canonHost = normalizeHostname(parsedCanonical.hostname);
    const finalHost = normalizeHostname(page.finalUrl.hostname);
    if (canonHost === finalHost) {
      // Same hostname with wrong scheme or port (e.g. https:// page declaring http:// canonical)
      hasCanonicalOriginOrFragmentError = true;
      report(
        false,
        `canonical origin mismatch on same host: got "${parsedCanonical.origin}", expected "${page.finalUrl.origin}" (${effectiveCanonical})`,
      );
    } else if (!isLocalHost(finalHost)) {
      if (
        denyHosts.has(finalHost) &&
        !isLoopbackHost(finalHost) &&
        (isLoopbackHost(canonHost) || allowedHosts.has(canonHost))
      ) {
        hasCanonicalOriginOrFragmentError = true;
        report(
          false,
          `canonical leaks non-production origin "${parsedCanonical.origin}" on denied/production host "${page.finalUrl.origin}"`,
        );
      } else {
        warn(
          `canonical origin "${parsedCanonical.origin}" differs from tested origin "${page.finalUrl.origin}" (set CANONICAL_ORIGIN to verify expected origin)`,
        );
      }
    }
  }

  const canonicalOnTested = rebaseToTestedOrigin(effectiveCanonical, page.finalUrl);
  if (!canonicalOnTested) return;
  const matchesFinal = canonicalOnTested.href === page.finalUrl.href;

  if (matchesFinal) {
    if (!hasCanonicalOriginOrFragmentError) {
      report(true, 'canonical matches final URL verbatim (normalized)');
    }
  } else if (!hasCanonicalPlaceholderError) {
    if (page.hops.length > 0) {
      report(
        false,
        `redirect landed on non-canonical URL "${page.finalUrl.pathname}${page.finalUrl.search}" (canonical is "${canonicalOnTested.pathname}${canonicalOnTested.search}")`,
      );
    }
    const target = await fetchOnce(canonicalOnTested, 200);
    if (target.timedOut) {
      report(false, `canonical target timed out after ${requestTimeoutMs}ms`);
    } else {
      const redirectNote = target.location ? ` -> ${target.location}` : '';
      report(target.status === 200, `canonical target returns ${target.status}${redirectNote}`);
      if (target.status === 200) {
        const targetHead = parseHeadSignals(target.body);
        const targetOwn = targetHead.canonicals[0] || parseLinkHeaderCanonicals(target.linkHeaders)[0];
        const rebasedTargetOwn = targetOwn ? rebaseToTestedOrigin(targetOwn, canonicalOnTested) : undefined;
        const isSelfCanonical =
          rebasedTargetOwn !== undefined && rebasedTargetOwn.href === canonicalOnTested.href;
        report(isSelfCanonical, `canonical target's own canonical: ${targetOwn ?? '(none)'}`);
      }
    }
  }

  if (head.next) {
    const rebasedNext = rebaseToTestedOrigin(head.next, page.finalUrl);
    if (!rebasedNext) {
      report(false, `rel="next" is not a valid URL: "${head.next}"`);
    } else {
      const loopsToSelf =
        rebasedNext.href === page.finalUrl.href || rebasedNext.href === canonicalOnTested.href;
      report(!loopsToSelf, `rel="next" (secondary signal): ${head.next}`);
    }
  }
}

try {
  for (const spec of inputSpecs) {
    await checkUrl(spec);
  }
} catch (error) {
  console.error(`\nAborted: ${error.message}`);
  process.exit(2);
}

console.log(`\nCompleted (${requestCount} HTTP request${requestCount === 1 ? '' : 's'})`);
process.exit(hasProblem ? 1 : 0);
