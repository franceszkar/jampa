const servicesNode = document.querySelector('#services');
const profilesNode = document.querySelector('#profiles');
const systemNode = document.querySelector('#system');
const clockNode = document.querySelector('#clock');
const logsDialog = document.querySelector('#logs');
const speechText = document.querySelector('#speech-text');
const characterCount = document.querySelector('#character-count');
const voiceSearch = document.querySelector('#voice-search');
const voiceList = document.querySelector('#voice-list');
const generateButton = document.querySelector('#generate-speech');
const studioError = document.querySelector('#studio-error');
const audioEditor = document.querySelector('#audio-editor');
const speechPlayer = document.querySelector('#speech-player');
const downloadSpeech = document.querySelector('#download-speech');
const waveform = document.querySelector('#waveform');
const gainControl = document.querySelector('#gain-control');
const speedControl = document.querySelector('#speed-control');
const toneControl = document.querySelector('#tone-control');
const generationSpeed = document.querySelector('#generation-speed');
const generationCfg = document.querySelector('#generation-cfg');
const generationNfe = document.querySelector('#generation-nfe');
const generationCrossfade = document.querySelector('#generation-crossfade');
const useGeneratedSource = document.querySelector('#use-generated-source');
const recursiveFile = document.querySelector('#recursive-file');
const recursiveName = document.querySelector('#recursive-name');
const recursiveTranscript = document.querySelector('#recursive-transcript');
const recursivePreview = document.querySelector('#recursive-preview');
const saveRecursiveVoice = document.querySelector('#save-recursive-voice');
const pendingServices = new Map();
const serviceErrors = new Map();
let pendingProfile = null;
let latestData = null;
let ttsModelState = null;
let availableVoices = [];
let selectedVoice = '';
let voicesLoaded = false;
let generatingSpeech = false;
let originalAudio = null;
let currentAudio = null;
let originalBlob = null;
let audioUrl = null;
let currentBlob = null;
let generatedTranscript = '';
let recursiveSource = null;
let recursiveSourceUrl = null;
let recursiveIteration = 1;
let deletingVoice = '';

const acronyms = { tts: 'TTS', stt: 'STT', api: 'API', agent: 'LLM' };
const label = name => name.split('-').map(part => acronyms[part] || part[0].toUpperCase() + part.slice(1)).join(' ');
const duration = seconds => {
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = seconds % 60;
  return [h, m, s].map(value => String(value).padStart(2, '0')).join(':');
};

function updateGenerateButton() {
  const tts = latestData?.services.find(service => service.name === 'tts-service');
  const ready = tts?.state === 'healthy';
  generateButton.disabled = !ready || !selectedVoice || !speechText.value.trim() || generatingSpeech;
  updateRecursiveButton();
}

function renderVoices() {
  const query = voiceSearch.value.trim().toLowerCase();
  const matches = availableVoices.filter(voice => voice.name.toLowerCase().includes(query));
  if (!matches.length) {
    const message = document.createElement('p'); message.className = 'muted';
    message.textContent = voicesLoaded ? 'No matching voices.' : 'TTS must be healthy to load voices.';
    voiceList.replaceChildren(message); return;
  }
  voiceList.replaceChildren(...matches.map(voice => {
    const row = document.createElement('div');
    row.className = `voice-option${voice.name === selectedVoice ? ' selected' : ''}`;
    const button = document.createElement('button'); button.className = 'voice-select';
    const name = document.createElement('span'); name.textContent = voice.name;
    const type = document.createElement('small'); type.textContent = voice.name === 'default' ? 'Protected' : 'Cloned voice';
    button.append(name, type);
    button.onclick = () => { selectedVoice = voice.name; renderVoices(); updateGenerateButton(); };
    row.append(button);
    if (voice.name !== 'default') {
      const remove = document.createElement('button'); remove.className = 'delete-voice';
      remove.title = `Delete ${voice.name}`; remove.setAttribute('aria-label', `Delete voice ${voice.name}`);
      remove.disabled = deletingVoice === voice.name;
      remove.innerHTML = deletingVoice === voice.name ? '<span class="button-spinner"></span>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-2 6h10l-.7 11H7.7L7 9Zm3 2v7h2v-7h-2Zm4 0v7h2v-7h-2Z"/></svg>';
      remove.onclick = event => { event.stopPropagation(); void deleteVoice(voice.name); };
      row.append(remove);
    }
    return row;
  }));
}

async function deleteVoice(name) {
  if (name === 'default' || !window.confirm(`Delete voice “${name}” and its reference audio permanently?`)) return;
  deletingVoice = name; studioError.textContent = ''; renderVoices();
  try {
    await request(`/api/tts/voices/${encodeURIComponent(name)}`, { method: 'DELETE' });
    if (selectedVoice === name) selectedVoice = 'default';
    voicesLoaded = false; await loadVoices();
  } catch (error) {
    studioError.textContent = error.message;
  } finally {
    deletingVoice = ''; renderVoices(); updateGenerateButton();
  }
}

async function loadVoices() {
  try {
    const data = await request('/api/tts/voices');
    availableVoices = data.voices || [];
    selectedVoice = availableVoices.some(voice => voice.name === selectedVoice)
      ? selectedVoice : availableVoices[0]?.name || '';
    voicesLoaded = true;
    studioError.textContent = '';
  } catch (error) {
    voicesLoaded = false;
    studioError.textContent = error.message;
  }
  renderVoices(); updateGenerateButton();
}

function syncTtsStudio(services) {
  const tts = services.find(service => service.name === 'tts-service');
  const readyNode = document.querySelector('#tts-ready');
  readyNode.className = `status ${tts?.state || 'stopped'}`;
  readyNode.textContent = `TTS ${tts?.state || 'stopped'}`;
  if (tts?.state === 'healthy' && !voicesLoaded) void loadVoices();
  if (tts?.state !== 'healthy') voicesLoaded = false;
  updateGenerateButton();
}

function audioContext() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) throw new Error('This browser does not support audio editing.');
  return new Context();
}

function bufferToWav(buffer) {
  const channels = buffer.numberOfChannels;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const output = new ArrayBuffer(44 + buffer.length * blockAlign);
  const view = new DataView(output);
  const write = (offset, value) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  write(0, 'RIFF'); view.setUint32(4, 36 + buffer.length * blockAlign, true); write(8, 'WAVE');
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, channels, true); view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * blockAlign, true); view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, buffer.length * blockAlign, true);
  let offset = 44;
  for (let frame = 0; frame < buffer.length; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(channel)[frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true); offset += 2;
    }
  }
  return new Blob([output], { type: 'audio/wav' });
}

function drawWave(buffer) {
  const ratio = window.devicePixelRatio || 1;
  const width = waveform.clientWidth;
  const height = waveform.clientHeight;
  waveform.width = Math.round(width * ratio); waveform.height = Math.round(height * ratio);
  const context = waveform.getContext('2d'); context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);
  const gradient = context.createLinearGradient(0, 0, width, 0);
  gradient.addColorStop(0, '#8250d2'); gradient.addColorStop(1, '#d08aff');
  context.strokeStyle = gradient; context.lineWidth = 1.5; context.beginPath();
  const samples = buffer.getChannelData(0); const stride = Math.max(1, Math.floor(samples.length / width));
  for (let x = 0; x < width; x += 1) {
    let min = 1, max = -1;
    for (let index = x * stride; index < Math.min(samples.length, (x + 1) * stride); index += 1) {
      min = Math.min(min, samples[index]); max = Math.max(max, samples[index]);
    }
    context.moveTo(x, (1 + min) * height / 2); context.lineTo(x, (1 + max) * height / 2);
  }
  context.stroke();
}

function useAudio(buffer, blob) {
  currentAudio = buffer;
  currentBlob = blob;
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(blob);
  speechPlayer.src = audioUrl; downloadSpeech.href = audioUrl;
  document.querySelector('#audio-duration').textContent = duration(Math.round(buffer.duration));
  audioEditor.hidden = false; drawWave(buffer);
}

async function generateSpeech() {
  generatingSpeech = true; studioError.textContent = ''; updateGenerateButton();
  generateButton.innerHTML = '<span class="button-spinner"></span> Generating…';
  try {
    const response = await fetch('/api/tts/speech', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: speechText.value.trim(), voice: selectedVoice,
        speed: Number(generationSpeed.value) / 100,
        cfgStrength: Number(generationCfg.value) / 10,
        nfeStep: Number(generationNfe.value),
        crossFadeDuration: Number(generationCrossfade.value) / 1000,
      }),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({})); throw new Error(detail.detail || `Generation failed (${response.status})`);
    }
    const blob = await response.blob(); originalBlob = blob; generatedTranscript = speechText.value.trim();
    const context = audioContext();
    originalAudio = await context.decodeAudioData(await blob.arrayBuffer()); await context.close();
    resetControls(); useAudio(originalAudio, blob);
  } catch (error) {
    studioError.textContent = error.message;
  } finally {
    generatingSpeech = false; generateButton.innerHTML = '<span class="button-label">Generate Speech</span>'; updateGenerateButton();
  }
}

async function applyExpression() {
  if (!originalAudio) return;
  const button = document.querySelector('#apply-expression'); button.disabled = true; button.textContent = 'Rendering…';
  try {
    const speed = Number(speedControl.value) / 100;
    const frames = Math.ceil(originalAudio.length / speed);
    const offline = new OfflineAudioContext(originalAudio.numberOfChannels, frames, originalAudio.sampleRate);
    const source = offline.createBufferSource(); source.buffer = originalAudio; source.playbackRate.value = speed;
    const tone = offline.createBiquadFilter(); tone.type = 'highshelf'; tone.frequency.value = 1800; tone.gain.value = Number(toneControl.value) * 1.5;
    const compressor = offline.createDynamicsCompressor(); compressor.threshold.value = -8; compressor.ratio.value = 3;
    const gain = offline.createGain(); gain.gain.value = Number(gainControl.value) / 100;
    source.connect(tone).connect(compressor).connect(gain).connect(offline.destination); source.start();
    const rendered = await offline.startRendering(); useAudio(rendered, bufferToWav(rendered));
  } catch (error) {
    studioError.textContent = `Audio processing failed: ${error.message}`;
  } finally { button.disabled = false; button.textContent = 'Apply Changes'; }
}

function resetControls() {
  gainControl.value = 100; speedControl.value = 100; toneControl.value = 0;
  updateControlLabels();
  document.querySelectorAll('[data-preset]').forEach(button => button.classList.toggle('active', button.dataset.preset === 'neutral'));
}

function updateControlLabels() {
  document.querySelector('#gain-value').textContent = `${gainControl.value}%`;
  document.querySelector('#speed-value').textContent = `${(Number(speedControl.value) / 100).toFixed(2)}×`;
  document.querySelector('#tone-value').textContent = Number(toneControl.value) > 0 ? `+${toneControl.value}` : toneControl.value;
}

function updateGenerationLabels() {
  document.querySelector('#generation-speed-value').textContent = `${(Number(generationSpeed.value) / 100).toFixed(2)}×`;
  document.querySelector('#generation-cfg-value').textContent = (Number(generationCfg.value) / 10).toFixed(1);
  document.querySelector('#generation-nfe-value').textContent = generationNfe.value;
  document.querySelector('#generation-crossfade-value').textContent = `${generationCrossfade.value} ms`;
}

function updateRecursiveButton() {
  const tts = latestData?.services.find(service => service.name === 'tts-service');
  useGeneratedSource.disabled = !currentBlob;
  saveRecursiveVoice.disabled = !recursiveSource || !recursiveName.value.trim()
    || !recursiveTranscript.value.trim() || tts?.state !== 'healthy';
}

function selectRecursiveSource(blob, description, transcript = '') {
  recursiveSource = blob;
  if (recursiveSourceUrl) URL.revokeObjectURL(recursiveSourceUrl);
  recursiveSourceUrl = URL.createObjectURL(blob);
  recursivePreview.src = recursiveSourceUrl; recursivePreview.hidden = false;
  document.querySelector('#recursive-stage').textContent = description;
  if (transcript) recursiveTranscript.value = transcript;
  if (!recursiveName.value.trim()) recursiveName.value = `jampa-enhanced-r${recursiveIteration}`;
  document.querySelector('#recursive-result').textContent = '';
  updateRecursiveButton();
}

async function saveEnhancedVoice() {
  const buttonLabel = saveRecursiveVoice.textContent;
  saveRecursiveVoice.disabled = true; saveRecursiveVoice.innerHTML = '<span class="button-spinner"></span> Saving voice…';
  document.querySelector('#recursive-result').textContent = '';
  document.querySelector('#recursive-result').classList.remove('failed');
  try {
    const form = new FormData();
    form.append('name', recursiveName.value.trim());
    form.append('ref_text', recursiveTranscript.value.trim());
    form.append('file', recursiveSource, recursiveSource.name || `jampa-r${recursiveIteration}.wav`);
    const saved = await request('/api/tts/voices', { method: 'POST', body: form });
    selectedVoice = saved.name; voicesLoaded = false; await loadVoices();
    recursiveIteration += 1;
    recursiveName.value = `jampa-enhanced-r${recursiveIteration}`;
    document.querySelector('#recursive-result').textContent = `Saved “${saved.name}” and selected it for the next generation.`;
  } catch (error) {
    document.querySelector('#recursive-result').textContent = error.message;
    document.querySelector('#recursive-result').classList.add('failed');
  } finally {
    saveRecursiveVoice.textContent = buttonLabel; updateRecursiveButton();
  }
}

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.detail || `Request failed (${response.status})`);
  }
  return response.json();
}

function renderLatest() {
  if (latestData) servicesNode.replaceChildren(...latestData.services.map(renderService));
}

async function action(name, operation) {
  const service = latestData?.services.find(item => item.name === name);
  if (service?.processRunning && !service.managedByThisInstance
      && !window.confirm(`${label(name)} was started outside Control Panel. ${label(operation)} this verified process?`)) return;
  pendingServices.set(name, operation);
  serviceErrors.delete(name);
  renderLatest();
  try {
    await request(`/api/services/${name}/${operation}`, { method: 'POST' });
  } catch (error) {
    serviceErrors.set(name, error.message);
  } finally {
    pendingServices.delete(name);
    renderLatest();
    await refresh();
  }
}

async function applyProfile(profile) {
  pendingProfile = profile;
  for (const service of latestData.services) {
    pendingServices.set(service.name, latestData.profiles[profile].includes(service.name) ? 'starting' : 'stopping');
    serviceErrors.delete(service.name);
  }
  renderLatest();
  renderProfiles();
  try {
    await request(`/api/profiles/${profile}`, { method: 'POST' });
  } catch (error) {
    for (const service of latestData.services) serviceErrors.set(service.name, error.message);
  } finally {
    pendingProfile = null;
    pendingServices.clear();
    renderLatest();
    renderProfiles();
    await refresh();
  }
}

async function showLogs(name) {
  const data = await fetch(`/api/services/${name}/logs`).then(response => response.json());
  document.querySelector('#log-title').textContent = `${label(name)} logs`;
  document.querySelector('#log-content').textContent = data.lines.join('\n') || 'No captured logs.';
  logsDialog.showModal();
}

function renderService(service) {
  const health = service.health || {};
  const resources = service.resources || {};
  const pending = pendingServices.get(service.name);
  const error = serviceErrors.get(service.name);
  const external = service.processRunning && !service.managedByThisInstance;
  const card = document.createElement('article');
  card.className = `card${pending ? ' pending' : ''}`;
  card.setAttribute('aria-busy', pending ? 'true' : 'false');
  const visibleState = pending || (error ? 'error' : service.state);
  card.innerHTML = `<div class="row"><h3>${label(service.name)}</h3><span class="status ${visibleState}">${visibleState}</span></div>
    ${service.name === 'tts-service' ? '<div class="tts-model-slot"></div>' : ''}
    <div class="facts">Uptime: ${health.uptimeSeconds == null ? '—' : duration(health.uptimeSeconds)}<br>
    ${health.model ? `Model: ${health.model}<br>` : ''}
    Device: ${health.device || health.provider || '—'}<br>Requests: ${health.requestCount ?? '—'}<br>
    CPU / memory: ${resources.cpuPercent == null ? (external ? 'Unavailable for external process' : '—') : resources.cpuPercent + '% / ' + Math.round(resources.memoryBytes / 1048576) + ' MB'}
    ${error ? `<span class="error-message">${error}</span>` : ''}</div><div class="actions"></div>
    ${external ? `<div class="external-notice"><strong>External JAMPA process detected</strong><span>${service.canControlExternal ? 'Verified from its port, command and workspace path. Stop/Restart is available.' : 'Safety check could not verify this process, so lifecycle controls remain locked.'}</span></div>` : ''}
    ${pending ? `<div class="loading"><span class="spinner"></span><strong>${label(pending)}…</strong></div>` : ''}`;
  const actions = card.querySelector('.actions');
  if (service.name === 'tts-service') renderTtsModelSelector(card.querySelector('.tts-model-slot'), service, pending);
  const operations = service.processRunning
    ? (service.managedByThisInstance || service.canControlExternal ? ['restart', 'stop'] : [])
    : ['start'];
  for (const operation of operations) {
    const button = document.createElement('button'); button.textContent = label(operation);
    button.disabled = Boolean(pending); button.onclick = () => action(service.name, operation); actions.append(button);
  }
  const logs = document.createElement('button'); logs.textContent = 'Logs'; logs.disabled = Boolean(pending);
  logs.onclick = () => showLogs(service.name); actions.append(logs);
  return card;
}

function renderTtsModelSelector(container, service, pending) {
  if (!container || !ttsModelState) return;
  const wrapper = document.createElement('label'); wrapper.className = 'tts-model-select';
  const caption = document.createElement('span'); caption.textContent = 'Model';
  const select = document.createElement('select');
  const activeModel = ttsModelState.activeModel === 'thonburitts' ? 'thonburian' : ttsModelState.activeModel;
  const displayedModel = service.processRunning && activeModel ? activeModel : ttsModelState.selectedModel;
  for (const model of ttsModelState.models) {
    const option = document.createElement('option'); option.value = model.id; option.textContent = model.name;
    option.selected = model.id === displayedModel; select.append(option);
  }
  select.disabled = service.state !== 'stopped' || service.processRunning || Boolean(pending) || !ttsModelState.editable;
  select.title = select.disabled ? 'Stop TTS completely before changing model' : 'Model used on the next Start';
  select.onchange = async () => {
    select.disabled = true; serviceErrors.delete('tts-service');
    try {
      ttsModelState = await request('/api/services/tts/model', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: select.value }),
      }).then(result => ({ ...ttsModelState, selectedModel: result.selectedModel }));
    } catch (error) {
      serviceErrors.set('tts-service', error.message);
    }
    await refresh();
  };
  wrapper.append(caption, select); container.append(wrapper);
}

function renderProfiles() {
  if (!latestData?.lifecycleEnabled) {
    profilesNode.textContent = 'Managed by Docker Compose';
    return;
  }
  profilesNode.replaceChildren(...Object.keys(latestData.profiles).map(profile => {
    const button = document.createElement('button');
    button.dataset.profile = profile;
    button.disabled = Boolean(pendingProfile);
    button.innerHTML = pendingProfile === profile ? '<span class="button-spinner"></span> Applying…' : label(profile);
    button.onclick = () => applyProfile(profile);
    return button;
  }));
}

async function refresh() {
  try {
    const [data, models] = await Promise.all([
      fetch('/api/services').then(response => response.json()),
      fetch('/api/services/tts/models').then(response => response.json()),
    ]);
    latestData = data;
    ttsModelState = models;
    servicesNode.replaceChildren(...data.services.map(renderService));
    renderProfiles();
    syncTtsStudio(data.services);
    clockNode.textContent = `Control uptime ${duration(data.uptimeSeconds)}`;
    const gpu = data.system.gpu;
    const host = `<div class="metric">CPU<strong>${data.system.cpuPercent ?? '—'}%</strong></div><div class="metric">Memory<strong>${data.system.memoryUsedBytes ? Math.round(data.system.memoryUsedBytes / 1073741824) + ' / ' + Math.round(data.system.memoryTotalBytes / 1073741824) + ' GB' : '—'}</strong></div>`;
    systemNode.innerHTML = host + (gpu ? `<div class="metric">GPU<strong>${gpu.name}</strong></div><div class="metric">VRAM<strong>${gpu.memoryUsedMb} / ${gpu.memoryTotalMb} MB</strong></div><div class="metric">GPU load<strong>${gpu.loadPercent}%</strong></div><div class="metric">Temperature<strong>${gpu.temperatureC}°C</strong></div>` : '<span>GPU metrics unavailable.</span>');
  } catch { clockNode.textContent = 'Control API unavailable'; }
}

document.querySelector('.close').onclick = () => logsDialog.close();
speechText.addEventListener('input', () => {
  characterCount.textContent = `${speechText.value.length} / ${speechText.maxLength}`;
  updateGenerateButton();
});
voiceSearch.addEventListener('input', renderVoices);
generateButton.addEventListener('click', generateSpeech);
for (const control of [gainControl, speedControl, toneControl]) control.addEventListener('input', updateControlLabels);
for (const control of [generationSpeed, generationCfg, generationNfe, generationCrossfade]) {
  control.addEventListener('input', updateGenerationLabels);
}
useGeneratedSource.addEventListener('click', () => {
  if (currentBlob) selectRecursiveSource(currentBlob, 'Current generated WAV selected', generatedTranscript);
});
recursiveFile.addEventListener('change', () => {
  const file = recursiveFile.files[0];
  if (file) selectRecursiveSource(file, `Uploaded source: ${file.name}`);
});
for (const input of [recursiveName, recursiveTranscript]) input.addEventListener('input', updateRecursiveButton);
saveRecursiveVoice.addEventListener('click', saveEnhancedVoice);
document.querySelector('#apply-expression').addEventListener('click', applyExpression);
document.querySelector('#reset-expression').addEventListener('click', () => {
  resetControls();
  if (originalAudio && originalBlob) useAudio(originalAudio, originalBlob);
});
const presets = {
  neutral: [100, 100, 0], soft: [82, 94, -3], energetic: [125, 108, 5], deep: [108, 90, -7],
};
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => {
  const [gain, speed, tone] = presets[button.dataset.preset];
  gainControl.value = gain; speedControl.value = speed; toneControl.value = tone; updateControlLabels();
  document.querySelectorAll('[data-preset]').forEach(candidate => candidate.classList.toggle('active', candidate === button));
}));
window.addEventListener('resize', () => { if (currentAudio) drawWave(currentAudio); });
await refresh();
setInterval(refresh, 5000);
