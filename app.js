const fileInput = document.querySelector('#fileInput');
const fileList = document.querySelector('#fileList');
const dropZone = document.querySelector('#dropZone');
const soundToggle = document.querySelector('#soundToggle');
const files = new Map();
const messages = [];
let maxPdfBytes = 12 * 1024 * 1024;
let selectedFileId = null;
let activeFileUrl = null;
let previewGeneration = 0;
let audioContext;
let rainBus;
let rainTimer;
let rainStopTimer;
let rainSources = [];

function updateLocalClock() {
  const now = new Date();
  document.querySelector('#clockTime').textContent = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).format(now);
  document.querySelector('#todayLabel').textContent = new Intl.DateTimeFormat(undefined, {
    weekday: 'long', month: 'long', day: 'numeric'
  }).format(now);
}
updateLocalClock();
window.setInterval(updateLocalClock, 1000);

const locationForm = document.querySelector('#locationForm');
const locationLabel = document.querySelector('#locationLabel');
const cityInput = document.querySelector('#cityInput');
const stateInput = document.querySelector('#stateInput');
function showLocation(city, state) {
  const location = [city, state].filter(Boolean).join(', ');
  locationLabel.textContent = location || 'Add your city & state';
  try {
    if (location) localStorage.setItem('solara-location', JSON.stringify({ city, state }));
    else localStorage.removeItem('solara-location');
  } catch { /* local storage may be unavailable */ }
}
function detectLocation() {
  if (!navigator.geolocation) {
    locationLabel.textContent = 'Location unavailable · set manually';
    return;
  }

  locationLabel.textContent = 'Finding your city & state…';
  try {
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const query = new URLSearchParams({
          latitude: coords.latitude,
          longitude: coords.longitude,
          localityLanguage: (navigator.language || 'en').split('-')[0]
        });
        const response = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?${query}`);
        if (!response.ok) throw new Error('Location lookup failed');
        const result = await response.json();
        const city = result.city || result.locality;
        const state = result.principalSubdivision;
        if (!city || !state) throw new Error('City or state unavailable');
        showLocation(city, state);
      } catch {
        locationLabel.textContent = 'Could not detect · set manually';
      }
    }, (error) => {
      locationLabel.textContent = error.code === 1
        ? 'Location permission denied · set manually'
        : 'Could not detect · set manually';
    }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 });
  } catch {
    locationLabel.textContent = 'Location unavailable · set manually';
  }
}
try {
  const savedLocation = JSON.parse(localStorage.getItem('solara-location') || '{}');
  if (savedLocation.city && savedLocation.state) showLocation(savedLocation.city, savedLocation.state);
} catch { /* use the editable location prompt */ }
detectLocation();
document.querySelector('#editLocation').addEventListener('click', () => {
  locationForm.hidden = !locationForm.hidden;
  if (!locationForm.hidden) {
    try {
      const savedLocation = JSON.parse(localStorage.getItem('solara-location') || '{}');
      cityInput.value = savedLocation.city || '';
      stateInput.value = savedLocation.state || '';
    } catch { /* keep the fields empty */ }
    cityInput.focus();
  }
});
locationForm.addEventListener('submit', (event) => {
  event.preventDefault();
  showLocation(cityInput.value.trim(), stateInput.value.trim());
  locationForm.hidden = true;
});

const timerDisplay = document.querySelector('#pomodoroTime');
const timerPhaseLabel = document.querySelector('#timerPhase');
const timerStart = document.querySelector('#timerStart');
let timerPhase = 'focus';
let secondsLeft = 25 * 60;
let timerInterval = null;
function drawTimer() {
  const minutes = Math.floor(secondsLeft / 60).toString().padStart(2, '0');
  const seconds = (secondsLeft % 60).toString().padStart(2, '0');
  timerDisplay.textContent = `${minutes}:${seconds}`;
}
function startTimer() {
  if (timerInterval) {
    window.clearInterval(timerInterval);
    timerInterval = null;
    timerStart.textContent = 'Resume';
    timerPhaseLabel.textContent = `${timerPhase === 'focus' ? 'Focus session' : 'Short break'} paused`;
    return;
  }
  timerStart.textContent = 'Pause';
  timerPhaseLabel.textContent = timerPhase === 'focus' ? 'Focus session in progress' : 'Short break in progress';
  timerInterval = window.setInterval(() => {
    secondsLeft -= 1;
    drawTimer();
    if (secondsLeft > 0) return;
    if (timerPhase === 'focus') {
      timerPhase = 'break';
      secondsLeft = 5 * 60;
      timerPhaseLabel.textContent = 'Focus complete · enjoy a short break';
    } else {
      window.clearInterval(timerInterval);
      timerInterval = null;
      timerPhase = 'focus';
      secondsLeft = 25 * 60;
      timerPhaseLabel.textContent = 'Break complete · ready for another focus session';
      timerStart.textContent = 'Start Pomodoro';
    }
    drawTimer();
  }, 1000);
}
timerStart.addEventListener('click', startTimer);
document.querySelector('#timerReset').addEventListener('click', () => {
  window.clearInterval(timerInterval);
  timerInterval = null;
  timerPhase = 'focus';
  secondsLeft = 25 * 60;
  timerPhaseLabel.textContent = 'Ready for a focus session';
  timerStart.textContent = 'Start Pomodoro';
  drawTimer();
});

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const documentViewer = document.querySelector('#documentViewer');
const readerCaption = document.querySelector('#readerCaption');
const readerDownload = document.querySelector('#readerDownload');

function revokeActiveFileUrl() {
  if (activeFileUrl) URL.revokeObjectURL(activeFileUrl);
  activeFileUrl = null;
  readerDownload.removeAttribute('href');
  readerDownload.hidden = true;
}

function showEmptyReader() {
  documentViewer.innerHTML = '<div class="reader-empty"><span class="reader-empty-icon">▤</span><strong>Your document will appear here</strong><span>Choose a PDF or drop one above to start reading.</span></div>';
  readerCaption.textContent = 'Upload a PDF, then read it here while you chat with Solara.';
}

async function showDocument(file, id) {
  selectedFileId = id;
  const generation = ++previewGeneration;
  renderFiles();
  revokeActiveFileUrl();
  documentViewer.replaceChildren();
  readerCaption.textContent = `${formatSize(file.size)} · Select this PDF and ask Solara about it.`;
  const extension = file.name.split('.').pop().toLowerCase();
  const objectUrl = URL.createObjectURL(file);
  activeFileUrl = objectUrl;
  readerDownload.href = objectUrl;
  readerDownload.download = file.name;
  readerDownload.hidden = false;

  if (extension === 'pdf' || file.type === 'application/pdf') {
    const frame = document.createElement('iframe');
    frame.className = 'pdf-frame';
    frame.title = `PDF reader: ${file.name}`;
    frame.src = objectUrl;
    documentViewer.append(frame);
    return;
  }
  if (['txt', 'md', 'rtf'].includes(extension) || file.type.startsWith('text/')) {
    try {
      const text = await file.text();
      if (generation !== previewGeneration) return;
      const content = document.createElement('pre');
      content.className = 'text-preview';
      content.textContent = text;
      documentViewer.append(content);
      readerCaption.textContent = `${formatSize(file.size)} · Text preview`;
      return;
    } catch { /* show the generic preview guidance below */ }
  }
  const message = document.createElement('div');
  message.className = 'reader-empty';
  const title = document.createElement('strong');
  title.textContent = file.name;
  const detail = document.createElement('span');
  detail.textContent = 'The in-page reader supports PDF and text files. Download this file to open it in another app.';
  message.append(title, detail);
  documentViewer.append(message);
}

function renderFiles() {
  fileList.replaceChildren();
  for (const [id, file] of files) {
    const item = document.createElement('li');
    item.className = 'file-row';
    const type = document.createElement('span');
    type.className = 'file-type';
    type.textContent = (file.name.split('.').pop() || 'FILE').slice(0, 4).toUpperCase();
    const meta = document.createElement('span');
    meta.className = 'file-meta';
    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = file.name;
    const size = document.createElement('span');
    size.className = 'file-size';
    size.textContent = formatSize(file.size);
    meta.append(name, size);
    const open = document.createElement('button');
    open.className = 'file-open';
    open.type = 'button';
    open.setAttribute('aria-label', `Read ${file.name}`);
    open.setAttribute('aria-current', String(id === selectedFileId));
    open.append(type, meta);
    open.addEventListener('click', () => showDocument(file, id));
    const remove = document.createElement('button');
    remove.className = 'remove-file';
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${file.name}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      files.delete(id);
      if (selectedFileId === id) {
        selectedFileId = null;
        previewGeneration += 1;
        revokeActiveFileUrl();
        showEmptyReader();
      }
      renderFiles();
    });
    item.append(open, remove);
    fileList.append(item);
  }
}

function addFiles(incoming) {
  let lastAdded;
  for (const file of incoming) {
    const id = `${file.name}-${file.size}-${file.lastModified}`;
    files.set(id, file);
    lastAdded = { id, file };
  }
  renderFiles();
  if (lastAdded) showDocument(lastAdded.file, lastAdded.id);
}

fileInput.addEventListener('change', () => {
  addFiles(fileInput.files);
  fileInput.value = '';
});
dropZone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileInput.click(); }
});
for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, (event) => { event.preventDefault(); dropZone.classList.add('dragover'); });
}
for (const eventName of ['dragleave', 'drop']) {
  dropZone.addEventListener(eventName, (event) => { event.preventDefault(); dropZone.classList.remove('dragover'); });
}
dropZone.addEventListener('drop', (event) => addFiles(event.dataTransfer.files));

const chatForm = document.querySelector('#chatForm');
const chatInput = document.querySelector('#chatInput');
const chatMessages = document.querySelector('#chatMessages');
const chatStatus = document.querySelector('#chatStatus');
const sendButton = chatForm.querySelector('button[type="submit"]');

fetch('/api/status')
  .then((response) => response.json())
  .then((status) => {
    const { configured } = status;
    if (Number.isFinite(status.maxPdfBytes) && status.maxPdfBytes > 0) maxPdfBytes = status.maxPdfBytes;
    document.querySelector('#chatConnection').innerHTML = `<span></span>${configured ? 'GPT ready' : 'API key needed'}`;
    if (!configured) chatStatus.textContent = status.hosted
      ? 'Add OPENAI_API_KEY to the hosting project settings to enable chat.'
      : 'Add your OpenAI API key to the server .env file to enable chat.';
  })
  .catch(() => {
    document.querySelector('#chatConnection').innerHTML = '<span></span> Start server to chat';
    chatStatus.textContent = 'Run npm start to connect the chat to the OpenAI API.';
  });

function appendMessage(role, content, pending = false) {
  const row = document.createElement('div');
  row.className = `message ${role === 'assistant' ? 'assistant-message' : 'user-message'}`;
  if (role === 'assistant') {
    const avatar = document.createElement('span');
    avatar.className = 'message-avatar';
    avatar.textContent = '✳';
    row.append(avatar);
  }
  const bubble = document.createElement('div');
  bubble.className = `message-bubble${pending ? ' pending' : ''}`;
  bubble.innerHTML = renderMarkdown(content);
  row.append(bubble);
  chatMessages.append(row);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  typesetMath(bubble);
  return row;
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function renderMarkdown(input) {
  let source = String(input).replace(/&#x20;/gi, ' ').replace(/\r/g, '');
  const math = [];
  const saveMath = (kind, equation) => {
    const index = math.push({ kind, equation }) - 1;
    return `\uE000MATH${index}\uE001`;
  };
  source = source
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, equation) => saveMath('display', equation))
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, equation) => saveMath('display', equation))
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, equation) => saveMath('inline', equation));

  let html = escapeHtml(source)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|\n)\s*[-*]\s+/g, '$1• ')
    .replace(/\n/g, '<br>');

  html = html.replace(/\uE000MATH(\d+)\uE001/g, (_, index) => {
    const part = math[Number(index)];
    const delimiter = part.kind === 'display' ? ['\\[', '\\]'] : ['\\(', '\\)'];
    const equation = part.equation.replace(/\\_/g, '_').replace(/\\\\(text|times|frac|cdot|mathrm|sqrt|left|right)/g, '\\$1');
    return `${delimiter[0]}${escapeHtml(equation)}${delimiter[1]}`;
  });
  return html;
}

function typesetMath(element) {
  if (window.MathJax?.typesetPromise) {
    window.MathJax.typesetPromise([element]).catch(() => {});
  }
}

function encodeFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Could not read this PDF. Please select it again.'));
    reader.readAsDataURL(file);
  });
}

async function sendMessage(text) {
  const content = text.trim();
  if (!content || sendButton.disabled) return;

  const selectedFile = files.get(selectedFileId);
  const selectedIsPdf = selectedFile && (selectedFile.type === 'application/pdf' || selectedFile.name.toLowerCase().endsWith('.pdf'));
  if (selectedIsPdf && selectedFile.size > maxPdfBytes) {
    chatStatus.textContent = `This PDF is over ${formatSize(maxPdfBytes)}. Choose a smaller PDF to ask questions about it.`;
    return;
  }

  document.querySelector('.suggestions').hidden = true;
  messages.push({ role: 'user', content });
  appendMessage('user', content);
  chatInput.value = '';
  chatInput.style.height = 'auto';
  sendButton.disabled = true;
  chatStatus.textContent = 'Solara is thinking…';
  const pending = appendMessage('assistant', 'Thinking…', true);

  try {
    const requestBody = { messages: messages.slice(-16) };
    if (selectedIsPdf) {
      chatStatus.textContent = `Attaching ${selectedFile.name} for Solara…`;
      requestBody.document = {
        filename: selectedFile.name,
        data: await encodeFileAsBase64(selectedFile)
      };
    }
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The chat request could not be completed.');
    const replyBubble = pending.querySelector('.message-bubble');
    if (window.MathJax?.typesetClear) window.MathJax.typesetClear([replyBubble]);
    replyBubble.innerHTML = renderMarkdown(data.reply);
    pending.querySelector('.message-bubble').classList.remove('pending');
    typesetMath(replyBubble);
    messages.push({ role: 'assistant', content: data.reply });
    chatStatus.textContent = 'Take your time. Ask a follow-up whenever you like.';
  } catch (error) {
    pending.remove();
    messages.pop();
    appendMessage('assistant', error.message || 'Could not reach Solara. Make sure the website server is running and try again.');
    chatStatus.textContent = 'Check the server setup, then try again.';
  } finally {
    sendButton.disabled = false;
    chatInput.focus();
  }
}

chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage(chatInput.value);
});
chatInput.addEventListener('input', () => {
  chatInput.style.height = 'auto';
  chatInput.style.height = `${Math.min(chatInput.scrollHeight, 130)}px`;
});
chatInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    chatForm.requestSubmit();
  }
});
document.querySelectorAll('[data-prompt]').forEach((button) => {
  button.addEventListener('click', () => sendMessage(button.dataset.prompt));
});

const rainVolume = document.querySelector('#rainVolume');
const rainVolumeValue = document.querySelector('#rainVolumeValue');

function updateRainVolume() {
  const volume = Number(rainVolume.value) / 100;
  rainVolumeValue.value = `${rainVolume.value}%`;
  rainVolumeValue.textContent = `${rainVolume.value}%`;
  rainVolume.style.setProperty('--volume-fill', `${rainVolume.value}%`);
  if (rainBus && audioContext) rainBus.gain.setTargetAtTime(volume, audioContext.currentTime, 0.06);
}
rainVolume.addEventListener('input', updateRainVolume);
updateRainVolume();

function createRainBed(bus) {
  const seconds = 8;
  const buffer = audioContext.createBuffer(1, audioContext.sampleRate * seconds, audioContext.sampleRate);
  const data = buffer.getChannelData(0);
  let brown = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    brown = (brown + 0.025 * white) / 1.025;
    data[i] = brown * 4.2;
  }

  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const highpass = audioContext.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 130;
  const lowpass = audioContext.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 4200;
  const bedGain = audioContext.createGain();
  bedGain.gain.value = 0.48;
  source.connect(highpass).connect(lowpass).connect(bedGain).connect(bus);
  source.start();
  rainSources.push(source);

  // Fine, soft droplets give the steady noise a more natural rain texture.
  const makeDrop = () => {
    if (soundToggle.getAttribute('aria-pressed') !== 'true' || !audioContext || audioContext.state !== 'running') return;
    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const envelope = audioContext.createGain();
    const filter = audioContext.createBiquadFilter();
    const pitch = 1500 + Math.random() * 3900;
    const duration = 0.07 + Math.random() * 0.11;
    filter.type = 'bandpass';
    filter.frequency.value = pitch;
    filter.Q.value = 0.7 + Math.random() * 1.2;
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(pitch, now);
    oscillator.frequency.exponentialRampToValueAtTime(pitch * (0.7 + Math.random() * 0.2), now + duration);
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.linearRampToValueAtTime(0.012 + Math.random() * 0.012, now + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(filter).connect(envelope).connect(bus);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
    window.setTimeout(() => {
      for (const node of [oscillator, envelope, filter]) {
        try { node.disconnect(); } catch { /* already disconnected */ }
      }
    }, (duration + 0.15) * 1000);
    rainTimer = window.setTimeout(makeDrop, 180 + Math.random() * 420);
  };
  makeDrop();
}

soundToggle.addEventListener('click', async () => {
  const isOn = soundToggle.getAttribute('aria-pressed') === 'true';
  if (isOn) {
    soundToggle.setAttribute('aria-pressed', 'false');
    soundToggle.setAttribute('aria-label', 'Turn on soothing rain');
    window.clearTimeout(rainTimer);
    if (rainBus && audioContext) {
      const oldBus = rainBus;
      oldBus.gain.setTargetAtTime(0, audioContext.currentTime, 0.12);
      for (const source of rainSources) {
        try { source.stop(audioContext.currentTime + 0.6); } catch { /* already stopped */ }
      }
      rainSources = [];
      window.clearTimeout(rainStopTimer);
      rainStopTimer = window.setTimeout(() => oldBus.disconnect(), 900);
      rainBus = null;
    }
    return;
  }

  try {
    audioContext ??= new (window.AudioContext || window.webkitAudioContext)();
    await audioContext.resume();
    rainBus = audioContext.createGain();
    rainBus.gain.value = Number(rainVolume.value) / 100;
    rainBus.connect(audioContext.destination);
    soundToggle.setAttribute('aria-pressed', 'true');
    soundToggle.setAttribute('aria-label', 'Turn off soothing rain');
    createRainBed(rainBus);
  } catch {
    soundToggle.setAttribute('aria-pressed', 'false');
    soundToggle.setAttribute('aria-label', 'Sound unavailable; try again');
  }
});

