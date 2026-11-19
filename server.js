const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);

// Read .env without a dependency. Existing environment variables take priority.
try {
  const envText = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const model = process.env.OPENAI_MODEL || 'gpt-6-luna';
const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/frutiger-wallpaper.png', ['frutiger-wallpaper.png', 'image/png']],
  ['/solara-night-wallpaper.png', ['solara-night-wallpaper.png', 'image/png']],
]);

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function readJson(request) {
  if (request.body !== undefined) {
    try {
      return Promise.resolve(typeof request.body === 'string' ? JSON.parse(request.body || '{}') : request.body);
    } catch {
      return Promise.reject(Object.assign(new Error('Request must contain valid JSON.'), { status: 400 }));
    }
  }
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 18_000_000) {
        reject(Object.assign(new Error('This request is too large. Choose a PDF under 12 MB.'), { status: 413 }));
        request.destroy();
      }
    });
    request.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); }
      catch { reject(Object.assign(new Error('Request must contain valid JSON.'), { status: 400 })); }
    });
    request.on('error', reject);
  });
}

async function handleChat(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Use POST to send a message.' });
  if (!process.env.OPENAI_API_KEY) {
    return sendJson(response, 503, { error: 'Add your OpenAI API key to the .env file, then restart Solara.' });
  }

  try {
    const { messages, document: documentInput } = await readJson(request);
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 16) {
      return sendJson(response, 400, { error: 'Send between 1 and 16 chat messages.' });
    }
    if (documentInput && (
      typeof documentInput.filename !== 'string' ||
      typeof documentInput.data !== 'string' ||
      documentInput.data.length > 16_777_216 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(documentInput.data) ||
      documentInput.data.length % 4 !== 0
    )) {
      return sendJson(response, 400, { error: 'The attached PDF is invalid or too large. Choose a PDF under 12 MB.' });
    }
    const input = [];
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      if (!message || !['user', 'assistant'].includes(message.role) ||
          typeof message.content !== 'string' || !message.content.trim() || message.content.length > 6000) {
        return sendJson(response, 400, { error: 'One of the chat messages is invalid.' });
      }
      const isCurrentQuestion = index === messages.length - 1 && message.role === 'user';
      if (documentInput && isCurrentQuestion) {
        input.push({
          role: message.role,
          content: [
            { type: 'input_file', filename: path.basename(documentInput.filename).replace(/[\r\n]/g, '').slice(0, 180), file_data: `data:application/pdf;base64,${documentInput.data}` },
            { type: 'input_text', text: message.content },
          ],
        });
      } else {
        input.push({ role: message.role, content: message.content });
      }
    }

    const apiResponse = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        instructions: 'You are Solara, a warm and clear study companion. Help learners understand ideas, make useful study plans, and learn actively. Explain concepts accurately in accessible language, ask a brief clarifying question when needed, and ground answers in any attached PDF. When useful, identify the page number supporting an answer. If you cannot find the answer in the PDF, say so clearly. Format mathematics with valid LaTeX: use \\( ... \\) inline or \\[ ... \\] on a separate line. Do not escape underscores inside math. For example, write \\[F_{\\text{wheel}} = P \\times A_{\\text{wheel}}\\].',
        input,
        max_output_tokens: 900,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const result = await apiResponse.json();
    if (!apiResponse.ok) {
      const message = result?.error?.message || 'OpenAI could not complete that request.';
      const status = apiResponse.status === 429 ? 429 : 502;
      return sendJson(response, status, { error: message });
    }
    const reply = (result.output_text || (result.output || [])
      .flatMap((item) => item.content || [])
      .filter((item) => item.type === 'output_text' && typeof item.text === 'string')
      .map((item) => item.text)
      .join('\n')).trim();
    if (!reply) return sendJson(response, 502, { error: 'The model returned an empty answer. Please try again.' });
    return sendJson(response, 200, { reply });
  } catch (error) {
    const status = error.status || (error.name === 'TimeoutError' ? 504 : 500);
    return sendJson(response, status, { error: error.message || 'The chat request failed.' });
  }
}

const server = http.createServer(async (request, response) => {
  const pathname = new URL(request.url, `http://${request.headers.host || 'localhost'}`).pathname;
  if (pathname === '/api/status' && request.method === 'GET') {
    return sendJson(response, 200, { configured: Boolean(process.env.OPENAI_API_KEY), hosted: false, maxPdfBytes: 12 * 1024 * 1024 });
  }
  if (pathname === '/api/chat') return handleChat(request, response);

  const entry = publicFiles.get(pathname);
  if (!entry || request.method !== 'GET') {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return response.end('Not found');
  }
  const [file, contentType] = entry;
  response.writeHead(200, {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(path.join(ROOT, file)).pipe(response);
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Solara Workplace is running at http://127.0.0.1:${PORT}`);
    if (!process.env.OPENAI_API_KEY) console.log('Set OPENAI_API_KEY in .env to enable GPT chat.');
  });
}

module.exports = { handleChat, sendJson };

