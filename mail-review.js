import {getMeetingMailReview} from './meeting-mail.js';

const mounts = new WeakMap();
const resultLabel = {
  sent: 'Envio confirmado pelo Resend.', rejected: 'O Resend recusou o acesso. Confira a chave e tente novamente.',
  unknown: 'O envio não pôde ser confirmado. Consulte o Resend antes de enviar outra vez.',
  sending: 'O envio está em andamento ou aguarda confirmação no Resend.',
  'needs-key': 'Ative sua chave do Resend em Preferências.',
  cancelled: 'O envio foi interrompido antes de chamar o Resend.', skipped: 'O envio ficou indisponível. Confira as preferências.'
};

function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

export async function setupMeetingMailReview(container, id, message = '') {
  const token = {};
  mounts.set(container, token);
  const state = await getMeetingMailReview(id);
  if (mounts.get(container) !== token) return;
  container.replaceChildren();
  container.hidden = !state;
  if (!state) return;
  const status = element('p', message, 'status');
  status.setAttribute('role', 'status');
  container.append(element('h2', 'E-mail da reunião'));
  const send = async (type, data, button) => {
    button.disabled = true;
    status.textContent = 'Enviando pelo Resend…';
    try {
      const result = await chrome.runtime.sendMessage({target: 'background', type, id, revision: state.revision, ...data});
      if (mounts.get(container) === token) {
        await setupMeetingMailReview(container, id, resultLabel[result?.status] || resultLabel.unknown);
      }
    } catch {
      status.textContent = resultLabel.unknown;
    }
  };

  if (state.ownerEmail) {
    const title = element('p', `Aviso de conclusão para ${state.ownerEmail}`);
    const ownerResult = resultLabel[state.ownerStatus];
    if (ownerResult) title.append(document.createTextNode(' · ' + ownerResult));
    container.append(title);
    if (state.ownerAvailable && state.ready) {
      const button = element('button', 'Enviar aviso de conclusão', 'secondary');
      button.type = 'button';
      button.addEventListener('click', event => {
        if (event.isTrusted) send('retry-ready-notice', {}, button);
      });
      container.append(button);
    }
  }

  if (state.shareStatus) container.append(element('p', 'Transcrição · ' + resultLabel[state.shareStatus]));
  if (state.shareAvailable && state.ready && state.contacts.length) {
    const form = element('form', '', 'meeting-mail-form');
    form.append(element('p', 'Selecione quem participou desta reunião e pode receber o texto completo da transcrição.'));
    const choices = state.contacts.map(contact => {
      const label = element('label', '');
      const input = document.createElement('input');
      input.type = 'checkbox';
      label.append(input, document.createTextNode(` ${contact.name} · ${contact.email}`));
      form.append(label);
      return {contact, input};
    });
    const consent = document.createElement('input');
    consent.type = 'checkbox';
    consent.required = true;
    const label = element('label', '', 'meeting-mail-consent');
    label.append(consent, document.createTextNode(' Conferi os destinatários e autorizo enviar o texto pelo Resend.'));
    const submit = element('button', 'Enviar transcrição por e-mail', 'secondary');
    submit.type = 'submit';
    submit.disabled = true;
    form.append(label, submit);
    let sending = false;
    form.addEventListener('input', () => {
      submit.disabled = sending || !consent.checked || !choices.some(choice => choice.input.checked);
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!event.isTrusted || submit.disabled || !consent.checked) return;
      const recipients = choices.filter(choice => choice.input.checked).map(choice => choice.contact);
      if (recipients.length) {
        sending = true;
        send('send-transcript-mail', {recipients, confirmed: true}, submit);
      }
    });
    container.append(form);
  } else if (state.shareAvailable && state.ready && !state.contacts.length) {
    container.append(element('p', 'Nenhum contato cadastrado corresponde aos falantes identificados.'));
  }
  if (!state.ready && (state.shareAvailable || state.ownerAvailable)) {
    const link = element('a', 'Ativar chave do Resend em Preferências', 'secondary');
    link.href = 'preferences.html#meeting-mail-settings';
    container.append(link);
  }
  container.append(status);
}
