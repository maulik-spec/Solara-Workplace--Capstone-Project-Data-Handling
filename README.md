# Solara Workplace

Solara is a study page with a moonlit purple dark mode, adjustable soothing rain ambience, a PDF reader with document-aware GPT chat, a local clock and editable city/state, and a Pomodoro timer.

## Run it

1. Install Node.js 18 or newer.
2. Copy `.env.example` to `.env` and replace the example with your OpenAI API key.
3. In this folder, run `npm start`.
4. Open `http://127.0.0.1:3000` in your browser.

The API key stays on the server. The page calls `/api/chat`, which forwards conversation messages to the OpenAI Responses API. When you select a PDF and send a chat message, the selected PDF is included with that request so Solara can answer questions about it. The in-page PDF viewer displays the document beside the chat. Local chat supports PDFs up to 12 MB. On Vercel, chat attachments are limited to 3 MB to fit the function request-size limit. API usage may incur charges on your OpenAI account. LaTeX equations in chat are typeset by MathJax loaded from its CDN, so formula formatting needs an internet connection.

## Deploy on Vercel

The `api/` functions provide the hosted chat and status endpoints. Add `OPENAI_API_KEY` in the Vercel project's Environment Variables for Production, then redeploy to enable Solara AI. Keep `.env` out of GitHub; it is ignored by Git.

