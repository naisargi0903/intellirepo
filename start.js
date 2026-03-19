// start.js — complete file

const http = require('http');
const https = require('https');

const BACKEND = "https://intellisense-backend-493971898606459.19.azure.databricksapps.com";

let lastToken = null;

const _createServer = http.createServer.bind(http);
http.createServer = function(opts, handler) {
  const h = typeof opts === 'function' ? opts : handler;
  return _createServer(typeof opts === 'function' ? null : opts, function(req, res) {

    // Step 1 — capture Databricks token
    const token = req.headers['x-forwarded-access-token'];
    if (token) {
      lastToken = token;
      const existing = res.getHeader('Set-Cookie') || [];
      const cookies = Array.isArray(existing) ? existing : [existing];
      cookies.push(`dbt=${token}; Path=/; SameSite=None; Secure`);
      res.setHeader('Set-Cookie', cookies);
    }

    // Step 2 — intercept /api/proxy/* and forward to backend
    if (req.url.startsWith('/api/proxy/')) {
      const backendPath = req.url.replace('/api/proxy', '');
      const backendUrl = new URL(BACKEND);

      let body = [];
      req.on('data', chunk => body.push(chunk));
      req.on('end', () => {
        body = Buffer.concat(body);

        const options = {
          hostname: backendUrl.hostname,
          path: backendPath,
          method: req.method,
          headers: {
            'Content-Type': req.headers['content-type'] || 'application/json',
            'Authorization': `Bearer ${lastToken}`,
            'Content-Length': body.length
          }
        };

        const proxyReq = https.request(options, (proxyRes) => {
          res.writeHead(proxyRes.statusCode, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          });
          proxyRes.pipe(res);
        });

        proxyReq.on('error', (e) => {
          res.writeHead(500);
          res.end(JSON.stringify({ error: e.message }));
        });

        if (body.length) proxyReq.write(body);
        proxyReq.end();
      });
      return;
    }

    // Step 3 — inject fetch interceptor script into HTML pages
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    let isHTML = false;
    let injected = false;

    const script = `<script>
(function() {
  const BACKEND = "${BACKEND}";
  const _fetch = window.fetch;
  window.fetch = function(url, opts) {
    opts = opts || {};
    const urlStr = typeof url === 'string' ? url : url.toString();
    if (urlStr.includes('intellisense-backend')) {
      const path = urlStr.replace(BACKEND, '');
      console.log('Proxying:', path);
      return _fetch('/api/proxy' + path, opts);
    }
    return _fetch(url, opts);
  };
  console.log('✅ Proxy interceptor active');
})();
</script>`;

    res.setHeader = (function(origSetHeader) {
      return function(name, value) {
        if (name.toLowerCase() === 'content-type' &&
            String(value).includes('text/html')) {
          isHTML = true;
        }
        return origSetHeader.call(res, name, value);
      };
    })(res.setHeader.bind(res));

    res.write = function(chunk, ...args) {
      if (isHTML && !injected && chunk) {
        injected = true;
        const patched = chunk.toString().replace('</head>', script + '</head>');
        return origWrite(Buffer.from(patched), ...args);
      }
      return origWrite(chunk, ...args);
    };

    res.end = function(chunk, ...args) {
      if (isHTML && !injected && chunk) {
        injected = true;
        const patched = chunk.toString().replace('</head>', script + '</head>');
        return origEnd(Buffer.from(patched), ...args);
      }
      return origEnd(chunk, ...args);
    };

    return h(req, res);
  });
};

// Step 4 — set env vars
process.env.NEXT_PUBLIC_CATALOG_URL = "https://intellisense-backend-493971898606459.19.azure.databricksapps.com/get-catalog";
process.env.NEXT_PUBLIC_TABLE_URL = "https://intellisense-backend-493971898606459.19.azure.databricksapps.com/get-tables";
// add all your other NEXT_PUBLIC_ vars here

process.env.PORT = "8000";
process.env.HOSTNAME = "0.0.0.0";

// Step 5 — start Next.js
require('./server.js');
