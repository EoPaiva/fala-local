import {asWav, updateSession} from './db.js';
import {canCompare, clipIndices, comparisonLabel, saveComparison, sourceForSegment, startTurbo} from './comparison.js';
import {connectGlossaryEditor} from './glossary-editor.js';

const get = id => document.getElementById(id);

export function setupTextReview({sessionId, getTracks, getLanguage = () => 'pt', pauseMeetingAudio, refreshTranscript}) {
  const dialog = get('text-dialog');
  const heading = get('text-dialog-heading');
  const preview = get('text-preview');
  const textarea = get('segment-text');
  const currentText = get('turbo-current');
  const editedText = get('turbo-edited');
  const suggestion = get('turbo-suggestion');
  const progress = get('turbo-progress');
  const status = get('text-review-status');
  const save = get('save-text');
  const close = get('close-text-review');
  const retry = get('retry-turbo');
  const glossary = connectGlossaryEditor({textarea, container: get('glossary-editor')});
  const batchFailures = new Set();
  let editing;
  let worker;
  let batch;
  let previewUrl;
  let saving = false;

  function stopWorker() {
    worker?.cancel();
    worker = undefined;
    progress.hidden = true;
  }

  function turboFailed(message) {
    stopWorker();
    suggestion.textContent = '';
    status.textContent = message;
    retry.hidden = false;
  }

  function showComparison(job, comparison) {
    job.candidate = comparison.text;
    get('turbo-current-heading').textContent = comparison.basis === 'small' ? 'Primeira leitura do Small' : 'Texto salvo na comparação';
    currentText.textContent = comparison.baseline;
    suggestion.textContent = comparison.text;
    const changed = job.segment.text.trim() !== comparison.baseline.trim();
    editedText.hidden = !changed;
    editedText.textContent = changed ? 'Texto atual: ' + job.segment.text : '';
    close.textContent = 'Fechar';
    save.hidden = job.conflict || job.candidate === job.segment.text.trim();
    const origin = comparison.backend === 'webgpu'
      ? 'Sugestão processada na GPU.' : 'Sugestão processada no processador.';
    status.textContent = comparisonLabel(comparison) + '. ' + origin;
  }

  async function runTurbo() {
    const job = editing;
    if (!job || worker || batch || saving || job.conflict) return;
    job.candidate = '';
    suggestion.textContent = '';
    save.hidden = true;
    retry.hidden = true;
    close.textContent = 'Cancelar';
    progress.hidden = false;
    status.textContent = 'Preparando o Turbo neste computador…';
    try {
      const task = startTurbo(job.pcm, job.segment, text => {
        if (editing === job && dialog.open && worker === task) status.textContent = text;
      }, getLanguage());
      worker = task;
      const result = await task.result;
      if (editing !== job || !dialog.open || worker !== task) return;
      const {record, outcome} = await saveComparison(sessionId, job.segment, result);
      if (editing !== job || !dialog.open || worker !== task) {
        if (!editing && !batch) refreshTranscript(record);
        return;
      }
      stopWorker();
      job.latest = record;
      const saved = record.segments.find(segment => segment.id === job.segment.id);
      job.conflict = outcome === 'stale' || saved?.text !== job.segment.text;
      if (saved?.turboComparison) showComparison(job, saved.turboComparison);
      if (job.conflict) {
        close.textContent = 'Fechar';
        status.textContent = 'O trecho mudou em outra aba. Feche e abra de novo para revisar o texto atualizado.';
      }
    } catch (error) {
      if (editing === job && dialog.open && error.name !== 'AbortError') {
        turboFailed(error.message || 'Falha ao iniciar o Turbo.');
      }
    }
  }

  function open(segment, mode, time) {
    if (dialog.open) return;
    if (editing) finishReview();
    const pcm = sourceForSegment(getTracks(), segment);
    const indices = clipIndices(pcm, segment);
    if (mode === 'turbo' && !segment.turboComparison && (!canCompare(pcm, segment) || batch)) return;
    const comparison = mode === 'turbo';
    const job = editing = {segment, mode, pcm};
    heading.textContent = comparison
      ? segment.turboComparison ? 'Comparação com Turbo' : 'Reprocessar com Turbo'
      : 'Editar texto';
    get('text-dialog-segment').textContent = `${time} · ${segment.name || 'A identificar'}`;
    get('text-editor').hidden = comparison;
    get('turbo-comparison').hidden = !comparison;
    textarea.value = segment.text;
    if (!comparison) glossary?.reset();
    const smallKnown = typeof segment.smallText === 'string';
    get('turbo-current-heading').textContent = smallKnown ? 'Primeira leitura do Small' : 'Texto salvo na comparação';
    currentText.textContent = smallKnown ? segment.smallText : segment.text;
    editedText.hidden = true;
    editedText.textContent = '';
    suggestion.textContent = '';
    status.textContent = '';
    close.textContent = 'Cancelar';
    save.textContent = comparison ? 'Aplicar sugestão' : 'Salvar texto';
    save.hidden = comparison;
    retry.hidden = true;
    preview.hidden = !indices;
    if (indices) {
      previewUrl = URL.createObjectURL(asWav(pcm.slice(...indices)));
      preview.src = previewUrl;
    }
    dialog.showModal();
    if (comparison) {
      close.focus();
      if (segment.turboComparison) showComparison(job, segment.turboComparison);
      else runTurbo();
    } else {
      textarea.focus();
    }
  }

  get('text-review').addEventListener('submit', async event => {
    event.preventDefault();
    const job = editing;
    if (!job || saving || job.conflict || save.hidden) return;
    const text = job.mode === 'edit' ? textarea.value.trim() : job.candidate;
    if (!text) {
      status.textContent = 'Digite o texto do trecho.';
      textarea.focus();
      return;
    }
    const baseline = job.segment;
    saving = true;
    save.disabled = true;
    close.disabled = true;
    try {
      let conflict = false;
      const updated = await updateSession(sessionId, record => {
        const saved = record.segments.find(segment => segment.id === baseline.id);
        conflict = !saved || saved.text !== baseline.text || saved.start !== baseline.start || saved.end !== baseline.end ||
          (job.mode === 'turbo' && saved.speakerId !== baseline.speakerId);
        if (conflict) return record;
        const segments = record.segments.map(segment => segment.id === baseline.id ? {...segment, text} : segment);
        return {...record, segments};
      });
      job.latest = updated;
      if (conflict) {
        job.conflict = true;
        status.textContent = 'O trecho mudou em outra aba. Feche e abra de novo para revisar o texto atualizado.';
        save.hidden = true;
        return;
      }
      dialog.close();
    } catch {
      status.textContent = 'Não foi possível salvar o texto.';
    } finally {
      saving = false;
      save.disabled = false;
      close.disabled = false;
    }
  });

  preview.addEventListener('play', pauseMeetingAudio);
  close.addEventListener('click', () => {
    stopWorker();
    dialog.close();
  });
  retry.addEventListener('click', runTurbo);
  dialog.addEventListener('cancel', event => {
    if (saving) event.preventDefault();
    else stopWorker();
  });
  function finishReview() {
    stopWorker();
    preview.pause();
    preview.removeAttribute('src');
    preview.load();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    const job = editing;
    editing = undefined;
    if (job?.latest) refreshTranscript(job.latest, job.segment.id, job.mode);
  }

  dialog.addEventListener('close', () => {
    if (!dialog.open) finishReview();
  });
  window.addEventListener('pagehide', () => {
    cancelBatch();
    stopWorker();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (dialog.open) dialog.close();
  });

  function pending(segments) {
    const tracks = getTracks();
    const remaining = segments.filter(segment =>
      !segment.turboComparison && canCompare(sourceForSegment(tracks, segment), segment));
    return [
      ...remaining.filter(segment => !batchFailures.has(segment.id)),
      ...remaining.filter(segment => batchFailures.has(segment.id))
    ];
  }

  async function compareNext(segments, report) {
    if (batch || editing) return;
    const targets = pending(segments).slice(0, 3);
    if (!targets.length) return;
    const queue = batch = {canceled: false};
    let checked = 0;
    let failed = 0;
    try {
      for (const [index, segment] of targets.entries()) {
        if (queue.canceled) break;
        const prefix = `Trecho ${index + 1} de ${targets.length}`;
        report({active: true, message: prefix + ' · Preparando o Turbo neste computador…'});
        try {
          queue.task = startTurbo(sourceForSegment(getTracks(), segment), segment, text => {
            if (!queue.canceled) report({active: true, message: prefix + ' · ' + text});
          }, getLanguage());
          const result = await queue.task.result;
          if (queue.canceled) break;
          const {record, outcome} = await saveComparison(sessionId, segment, result);
          refreshTranscript(record);
          if (outcome === 'stale') {
            failed++;
            batchFailures.add(segment.id);
          } else {
            checked++;
            batchFailures.delete(segment.id);
          }
        } catch {
          if (!queue.canceled) {
            failed++;
            batchFailures.add(segment.id);
          }
        }
      }
    } finally {
      batch = undefined;
      const ending = queue.canceled ? 'Comparação cancelada.' : 'Comparação concluída.';
      const count = checked === 1 ? '1 trecho comparado.' : `${checked} trechos comparados.`;
      const failures = failed ? ` ${failed} sem resultado.` : '';
      report({active: false, message: ending + ' ' + count + failures});
    }
  }

  function cancelBatch() {
    if (!batch) return;
    batch.canceled = true;
    batch.task?.cancel();
  }

  return {
    pending,
    compareNext,
    cancelBatch,
    button(segment, mode, label, time) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text';
      button.dataset.textReview = mode;
      button.textContent = label;
      button.setAttribute('aria-label', `${label} em ${time}`);
      if (mode === 'turbo') {
        button.disabled = !segment.turboComparison && (!canCompare(sourceForSegment(getTracks(), segment), segment) || Boolean(batch));
      }
      button.addEventListener('click', () => open(segment, mode, time));
      return button;
    }
  };
}
