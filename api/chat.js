const { handleChat } = require('../server');

module.exports = async function chat(request, response) {
  return handleChat(request, response);
};

