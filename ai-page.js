import {getSession} from './db.js';
import {PROVIDERS, resolveProvider, requestMeetingAI, transcriptForAI} from './byok.js';
import {TRANSCRIPTION_LANGUAGES} from './preferences.js';

const get = id => document.getElementById(id);
const id = location.hash.slice(1);
const selection = get('provider');
const model = get('model');
const endpoint = get('endpoint');
const key = get('key');
const task = get('task');
const language = get('response-language');
const consent = get('consent');
const generate = get('generate');
const cancel = get('cancel-ai');
const status = get('ai-status');
const answer = get('answer');
let transcript = '';
let pending;

const presets = [
  ['Resumo curto', 'Resuma a reunião em até cinco tópicos.'],
  ['Resumo detalhado', 'Faça um resumo detalhado por assunto e preserve o contexto das decisões.'],
  ['Resumo com citações', 'Resuma os temas principais com citações curtas e seus horários exatos.'],
  ['Resumo e ações', 'Apresente um resumo curto e liste os próximos passos confirmados.'],
  ['Decisões', 'Liste decisões tomadas, com horário e contexto. Separe sugestões das decisões confirmadas.'],
  ['Destaques', 'Liste os pontos altos em tópicos com horários de referência.'],
  ['Tarefas', 'Liste as tarefas combinadas com responsável e prazo quando mencionados.'],
  ['Roteiro de slides', 'Prepare um roteiro de apresentação. Inclua o título de cada slide e tópicos com base na reunião.']
];
const extraPresets = [
  ['E-mail de acompanhamento', 'Redija um e-mail curto de acompanhamento com as decisões e os próximos passos confirmados.'],
  ['Pontos em aberto', 'Liste dúvidas, divergências e perguntas sem resposta. Cite os horários.'],
  ['Pauta da próxima reunião', 'Sugira uma pauta para a próxima reunião a partir dos pontos em aberto e das tarefas acordadas.']
];
for (const [id, info] of Object.entries(PROVIDERS)) selection.add(new Option(info.label, id));
for (const [code, label] of Object.entries(TRANSCRIPTION_LANGUAGES)) language.add(new Option(label, code));

function addPresets(container, entries) {
  for (const [label, text] of entries) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = label;
    button.addEventListener('click', () => { task.value = text; task.focus(); });
    container.append(button);
  }
}

addPresets(get('presets'), presets);
addPresets(get('extra-presets'), [...presets, ...extraPresets]);

const promptGoal = get('prompt-goal');
const usePrompt = get('use-prompt');
promptGoal.addEventListener('input', () => { usePrompt.disabled = !promptGoal.value.trim(); });
usePrompt.addEventListener('click', () => {
  const goal = promptGoal.value.trim();
  if (!goal) return;
  const format = get('prompt-format').value;
  task.value = `Use a transcrição para atender a este objetivo: ${goal}\n` +
    `Organize a resposta em formato de ${format}. Inclua horários como referência quando possível.`;
  get('prompt-helper').open = false;
  task.focus();
});

function update() {
  const custom = selection.value === 'custom';
  get('endpoint-label').hidden = !custom;
  endpoint.required = custom;
  key.required = Boolean(PROVIDERS[selection.value]?.needsKey);
  let resolved;
  try { resolved = resolveProvider(selection.value, endpoint.value); } catch {}
  const external = resolved ? !resolved.local : custom;
  get('consent-label').hidden = !external;
  consent.required = external;
  get('provider-note').textContent = external
    ? `Com sua confirmação, a geração envia a transcrição para ${resolved?.origin || 'o endereço escolhido'}. A chave fica apenas nesta aba.`
    : 'Inicie o servidor local e informe o ID de um modelo disponível nele. A chave só é necessária se seu servidor exigir.';
  generate.disabled = !transcript || Boolean(pending);
}

selection.addEventListener('change', () => {
  pending?.abort();
  consent.checked = false;
  key.value = '';
  update();
});
endpoint.addEventListener('input', () => {
  pending?.abort();
  consent.checked = false;
  key.value = '';
  update();
});
consent.addEventListener('change', () => { if (!consent.checked) pending?.abort(); });
cancel.addEventListener('click', () => pending?.abort());
window.addEventListener('pagehide', () => { pending?.abort(); key.value = ''; });
get('copy-answer').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(answer.textContent); status.textContent = 'Resultado copiado.'; }
  catch { status.textContent = 'Selecione o texto para copiar pelo navegador.'; }
});

get('ai-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!event.isTrusted || !transcript || pending) return;
  const typedModel = model.value.trim();
  const instruction = task.value.trim();
  const token = key.value.trim();
  if (!typedModel || !instruction) { status.textContent = 'Informe um modelo e um pedido.'; return; }
  const controller = new AbortController();
  pending = controller;
  generate.disabled = true;
  cancel.hidden = false;
  status.textContent = 'Preparando a solicitação…';
  try {
    const provider = resolveProvider(selection.value, endpoint.value);
    if (provider.needsKey && !token) throw new Error('Informe sua chave do provedor selecionado.');
    if (!provider.local && !consent.checked) throw new Error('Confirme o envio da transcrição ao provedor.');
    const allowed = await chrome.permissions.request({origins: [provider.permission]});
    if (controller.signal.aborted) throw new DOMException('Cancelada', 'AbortError');
    if (!allowed) throw new Error('O Chrome não concedeu acesso ao endereço do provedor.');
    status.textContent = 'Aguardando a resposta do provedor…';
    const timer = setTimeout(() => controller.abort(), 180000);
    try {
      const result = await requestMeetingAI({provider, key: token, model: typedModel, task: instruction,
        transcript, language: language.value, signal: controller.signal});
      answer.textContent = result;
      get('answer-box').hidden = false;
      status.textContent = 'Resultado pronto.';
    } finally { clearTimeout(timer); }
  } catch (error) {
    status.textContent = error.name === 'AbortError' ? 'A geração foi interrompida.' :
      error instanceof TypeError ? 'Não foi possível conectar ao provedor. Verifique o endereço e o servidor.' : error.message;
  } finally {
    pending = undefined;
    cancel.hidden = true;
    update();
  }
});

try {
  const session = id ? await getSession(id) : undefined;
  if (session?.segments?.length) {
    transcript = transcriptForAI(session.segments);
    if (Object.hasOwn(TRANSCRIPTION_LANGUAGES, session.language)) language.value = session.language;
    get('back').href = 'review.html#' + encodeURIComponent(id);
    get('meeting-label').textContent = `Transcrição de ${new Intl.DateTimeFormat('pt-BR', {dateStyle: 'long'}).format(session.createdAt)}`;
  } else status.textContent = 'Abra esta página a partir de uma reunião transcrita.';
} catch { status.textContent = 'Não foi possível carregar a transcrição local.'; }
update();
