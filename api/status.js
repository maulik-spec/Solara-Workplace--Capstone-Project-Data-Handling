const { sendJson } = require('../server');

module.exports = function status(request, response) {
  if (request.method !== 'GET') {
    return sendJson(response, 405, { error: 'Use GET to check Solara status.' });
  }
  return sendJson(response, 200, {
    configured: Boolean(process.env.OPENAI_API_KEY),
    hosted: true,
    maxPdfBytes: 3 * 1024 * 1024,
  });
};

