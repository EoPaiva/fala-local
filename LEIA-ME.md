# Fala Local 0.5.0

Extensão do Chrome para gravar e transcrever reuniões do Google Meet, com português brasileiro como idioma padrão. O pacote inclui Whisper Large-v3 Turbo e Silero. O áudio, o texto e as correções são salvos no perfil do Chrome. A transcrição usa modelos locais e dispensa a API e as legendas do Meet.

## Instalar

1. Extraia o ZIP completo.
2. Abra `chrome://extensions` no Chrome 116 ou mais recente.
3. Ative **Modo do desenvolvedor** e clique em **Carregar sem compactação**.
4. Selecione a pasta `meet-local-v0.5.0`, onde está o arquivo `manifest.json`.
5. Se o Meet já estiver aberto, atualize a página antes de usar a extensão.

Para manter o histórico, finalize qualquer reunião aberta, copie os arquivos da v0.5.0 para a mesma pasta da extensão instalada e clique em **Recarregar** em `chrome://extensions`. Atualize a página do Meet. Carregar a partir de outra pasta cria uma instalação separada, com histórico próprio.

## Gravar e revisar

1. Avise os participantes e entre na chamada. A barra do Fala Local aparece dentro do Meet. A gravação começa ao entrar em uma aba autorizada.
2. Para autorizar uma aba nova, use o ícone de áudio no Chrome uma vez. O atalho sugerido da extensão também aciona essa autorização. A permissão vale para a aba enquanto ela permanece no Meet.
3. Se for necessário autorizar o microfone, abra **Dispositivos de áudio** na própria barra. A gravação inclui a trilha do microfone. O áudio local fica pausado enquanto o Meet mostra o microfone desligado ou o estado fica indisponível.
4. Acompanhe a prévia visual em **Transcrição ao vivo**. Na tela de entrada, a extensão prepara o Turbo com silêncio gerado localmente. A barra usa uma janela curta no início de uma fala e atualiza o texto com uma passagem mais longa, usando a posição das palavras para unir os cortes. Em **Preferências**, a cadência rápida pode adiantar a revisão de uma fala anterior logo após a prévia seguinte. Quando o processamento se acumula, a barra volta ao áudio recente e mantém até 90 segundos para revisar as falas pendentes. Ao finalizar ou sair da chamada, o Turbo processa a gravação completa em segundo plano. Você pode fechar a aba de revisão durante esse processamento.
5. Clique no horário de uma fala para ouvir o áudio daquele ponto. O player oferece as trilhas separadas quando elas estão disponíveis. Clique no nome para corrigir a atribuição. A seção **Participantes** apresenta uma estimativa do tempo de fala identificado.
6. Use **Editar texto** na fala para corrigir palavras. **Reprocessar com Turbo** revisa só aquela faixa de tempo, com alguns segundos de contexto. Compare a sugestão com o texto atual e aplique se ela corresponder ao áudio. Você pode cancelar o processamento.
7. Use **Comparar próximos 3 trechos** para analisar em lote. A extensão compara a sugestão do Turbo com o texto salvo e marca divergências. Reuniões antigas que preservam a primeira leitura do Small continuam mostrando essa referência.

O Turbo usa WebGPU quando o Chrome disponibiliza um adaptador de hardware compatível. Se houver uma falha nessa execução, ele tenta pelo processador local, que pode levar mais tempo. O modelo já está no pacote e os dois modos funcionam sem conexão de rede.

## Preferências e organização

Em **Preferências**, escolha o nome exibido para seu microfone, o espaço padrão para novas gravações, se a barra pede confirmação antes de começar e se a revisão abre ao finalizar. Você pode organizar ou mover reuniões entre espaços na revisão. Os horários podem ser relativos ou seguir o relógio local. O título, o formato de data, a cor de destaque e os termos de destaque são personalizáveis. A notificação de destaque aparece na revisão.

O idioma selecionado na barra vale para a reunião e para o reprocessamento posterior. A opção de reutilizar o idioma considera o grupo de participantes identificados no histórico local. A interface usa português brasileiro.

**Salvar o chat** registra as mensagens atribuíveis que o Meet mostra com o chat aberto durante a gravação. O aviso de transcrição é opcional e depende de o Meet expor uma caixa de chat compatível. Quando a extensão não consegue usar a caixa, a barra oferece um botão para copiar o aviso. Na revisão, você pode copiar ou baixar a transcrição e o chat salvo em um arquivo TXT.

## Glossário

Dentro de **Editar texto**, use **Consultar glossário** para pesquisar nomes, siglas e gírias e inserir uma grafia. A opção **Dicionário PT-BR** usa a base ortográfica VERO incluída no pacote. O catálogo tem expressões mineiras e paulistas e as etiquetas indicam regiões onde há usos conhecidos.

[Fontes e licenças do glossário](GLOSSARIO-FONTES.md)

## IA da reunião com seu provedor

Abra **IA da reunião** em uma transcrição pronta. Escolha Ollama, LM Studio, OpenAI, Claude, Gemini, Groq, OpenRouter ou um endpoint compatível. Informe o modelo e a chave quando o provedor pedir. Você pode pedir um resumo, decisões, tarefas, destaques, um roteiro de slides ou fazer sua própria pergunta.

Para gerar com uma API externa, escolha o provedor e confirme o envio do texto. A extensão pede permissão do Chrome para o destino selecionado. A chave da IA permanece na aba. Ollama e LM Studio exigem o servidor e o modelo instalados no computador. As trilhas de áudio permanecem locais.

[Ollama](https://docs.ollama.com/openai) · [LM Studio](https://lmstudio.ai/docs/developer/openai-compat) · [OpenAI](https://platform.openai.com/docs/api-reference/chat/create)

## E-mail opcional

Em **Preferências**, você pode usar sua própria chave de envio do Resend e um remetente autorizado. O aviso automático enviado ao seu e-mail apenas informa que a transcrição está pronta. Para encaminhar o texto, confira e selecione os contatos cadastrados na revisão de cada reunião. A chave fica disponível até você fechar o Chrome. Os envios vêm desativados de fábrica. [Resend](https://resend.com/docs/api-reference/emails/send-batch-emails)

## Identificação e armazenamento

- Os nomes são associados pelo indicador de fala disponível na interface do Meet. Sinais ausentes ou ambíguos podem deixar trechos como **A identificar**. Isso pode acontecer quando falas se sobrepõem, quando cartões ficam fora da interface, ou quando o Meet muda o layout.
- Fala rápida, gírias e ruído podem afetar o texto. O tempo de processamento depende da duração da gravação e do computador.
- O áudio local usa cerca de 115 MB por hora por trilha, até 230 MB por hora com a aba e o microfone. O limite de uma gravação é de duas horas. Em **Minhas reuniões**, use **Excluir reunião** para apagar o áudio e a transcrição do perfil.
- Veja a [avaliação de fala rápida](BENCHMARK-V04.md), a [comparação da v0.2](BENCHMARK.md) e os [resultados de WebGPU](APERFEICOAMENTO.md).

## Componentes distribuídos

- [Whisper Large-v3 Turbo](https://huggingface.co/openai/whisper-large-v3-turbo) da OpenAI, na [conversão ONNX Q4 com tempos por palavra](https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped/tree/b3f77bf9a8c4d5ea3415827033d1ffea7955fd9a). O grafo do encoder aceita janelas de comprimentos variáveis usando os pesos originais. Licença em `models/whisper-turbo/`.
- [Silero VAD 6.2.3](https://github.com/snakers4/silero-vad/tree/5cd7945676eb32225748052e2e6a0580e4686a08). Licença em `models/silero-vad/`.
- [Transformers.js 3.8.1](https://github.com/huggingface/transformers.js) e [ONNX Runtime Web](https://github.com/microsoft/onnxruntime). Licenças e avisos em `vendor/`.
- Planeta de [upaiva.dev](https://upaiva.dev), animado com GSAP local, e ícone de áudio fornecido pelo autor. Os avisos do GSAP e da fonte Inter estão em `brand-assets/`.
