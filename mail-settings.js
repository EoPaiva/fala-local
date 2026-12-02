import {getMailSettings, mailKeyReady, parseRecipients, saveMailSettings} from './meeting-mail.js';

export async function setupMailSettings(container) {
  if (!container) return;
  container.classList.add('meeting-mail');
  container.innerHTML = `
    <div class="meeting-mail-heading">
      <h2>E-mail da reunião</h2>
      <p>Opcional. Use sua chave do Resend para enviar notificações e transcrições.</p>
    </div>
    <form class="meeting-mail-form">
      <div class="meeting-mail-options">
        <label><input name="notifyOwner" type="checkbox"> Avisar meu e-mail quando a transcrição ficar pronta</label>
        <label><input name="shareTranscript" type="checkbox"> Oferecer envio a participantes cadastrados</label>
      </div>
      <div class="meeting-mail-configuration" hidden>
        <label>Remetente autorizado no Resend
          <input name="sender" type="email" maxlength="254" placeholder="reunioes@empresa.com.br" autocomplete="off">
        </label>
        <label id="meeting-mail-owner">Meu e-mail
          <input name="ownerEmail" type="email" maxlength="254" autocomplete="off">
        </label>
        <label>Chave de envio do Resend
          <input name="secret" type="password" maxlength="192" autocomplete="off" spellcheck="false">
          <small id="meeting-mail-key-help">A chave fica disponível até o Chrome ser fechado.</small>
        </label>
        <label id="meeting-mail-recipients">Contatos autorizados
          <textarea name="contacts" rows="4" maxlength="16560" placeholder="Ana Silva | ana@empresa.com.br" spellcheck="false"></textarea>
          <small>Use um nome de exibição do Meet e um e-mail por linha, separados por |. Confira e selecione os destinatários na revisão de cada reunião.</small>
        </label>
        <label class="meeting-mail-consent"><input name="consent" type="checkbox"> Autorizo enviar os e-mails e o conteúdo selecionado ao Resend para reuniões iniciadas após salvar. O envio de transcrição contém apenas texto.</label>
      </div>
      <div class="meeting-mail-actions">
        <button type="submit" class="secondary">Salvar e-mail</button>
        <span role="status" class="status"></span>
      </div>
    </form>`;

  const form = container.querySelector('form');
  const fields = form.elements;
  const status = container.querySelector('[role="status"]');
  const button = form.querySelector('button');
  const configuration = form.querySelector('.meeting-mail-configuration');
  const owner = form.querySelector('#meeting-mail-owner');
  const recipients = form.querySelector('#meeting-mail-recipients');
  const help = form.querySelector('#meeting-mail-key-help');
  let ready = false;
  let savedContacts = [];

  const read = () => ({notifyOwner: fields.notifyOwner.checked, shareTranscript: fields.shareTranscript.checked,
    sender: fields.sender.value, ownerEmail: fields.ownerEmail.value,
    contacts: fields.shareTranscript.checked ? parseRecipients(fields.contacts.value) : savedContacts});

  function update() {
    const sending = fields.notifyOwner.checked || fields.shareTranscript.checked;
    configuration.hidden = !sending;
    fields.sender.required = sending;
    fields.secret.required = sending && !ready;
    fields.consent.required = sending;
    fields.ownerEmail.required = fields.notifyOwner.checked;
    fields.ownerEmail.disabled = !fields.notifyOwner.checked;
    fields.contacts.required = fields.shareTranscript.checked;
    fields.contacts.disabled = !fields.shareTranscript.checked;
    owner.hidden = !fields.notifyOwner.checked;
    recipients.hidden = !fields.shareTranscript.checked;
    help.textContent = ready ? 'Uma chave já está ativa nesta sessão do Chrome.' :
      'A chave fica disponível até o Chrome ser fechado.';
  }

  form.addEventListener('input', event => {
    if (event.target !== fields.consent) fields.consent.checked = false;
    status.textContent = '';
    update();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!event.isTrusted || button.disabled) return;
    button.disabled = true;
    try {
      const saved = await saveMailSettings(read(), fields.secret.value, fields.consent.checked);
      savedContacts = saved.contacts;
      fields.secret.value = '';
      fields.consent.checked = false;
      ready = await mailKeyReady();
      status.textContent = saved.notifyOwner || saved.shareTranscript
        ? 'Envio ativado para novas reuniões enquanto a chave estiver disponível.' : 'Envio por e-mail desativado.';
    } catch (error) {
      status.textContent = error.message || 'Não foi possível salvar o envio por e-mail.';
    } finally {
      button.disabled = false;
      update();
    }
  });
  window.addEventListener('pagehide', () => { fields.secret.value = ''; });

  button.disabled = true;
  try {
    const [settings, sessionReady] = await Promise.all([getMailSettings(), mailKeyReady()]);
    ready = sessionReady;
    savedContacts = settings.contacts;
    fields.notifyOwner.checked = settings.notifyOwner;
    fields.shareTranscript.checked = settings.shareTranscript;
    fields.sender.value = settings.sender;
    fields.ownerEmail.value = settings.ownerEmail;
    fields.contacts.value = settings.contacts.map(({name, email}) => `${name} | ${email}`).join('\n');
    if (!ready && (settings.notifyOwner || settings.shareTranscript)) {
      status.textContent = 'Informe a chave novamente. Avisos pendentes podem ser retomados na revisão da reunião.';
    }
  } catch {
    status.textContent = 'Não foi possível carregar as preferências de e-mail.';
  } finally {
    button.disabled = false;
    update();
  }
}
