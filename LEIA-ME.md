# Fala Local 0.4.8

Extensão do Chrome para gravar e transcrever reuniões do Google Meet em português. O pacote inclui Whisper Large-v3 Turbo e Silero. O áudio, o texto e as correções são salvos no perfil do Chrome. A transcrição usa modelos locais e dispensa a API e as legendas do Meet.

## Instalar

1. Extraia o ZIP completo.
2. Abra `chrome://extensions` no Chrome 116 ou mais recente.
3. Ative **Modo do desenvolvedor** e clique em **Carregar sem compactação**.
4. Selecione a pasta `meet-local-v0.4.8`, onde está o arquivo `manifest.json`.
5. Se o Meet já estiver aberto, atualize a página antes de usar a extensão.

Para manter o histórico, finalize qualquer reunião aberta, copie os arquivos da v0.4.8 para a mesma pasta da extensão instalada e clique em **Recarregar** em `chrome://extensions`. Atualize a página do Meet. Carregar a partir de outra pasta cria uma instalação separada, com histórico próprio.

## Gravar e revisar

1. Avise os participantes e entre na chamada. A barra do Fala Local aparece dentro do Meet. A gravação começa ao entrar em uma aba autorizada.
2. Para autorizar uma aba nova, use o ícone de áudio no Chrome uma vez. O atalho sugerido da extensão também aciona essa autorização. A permissão vale para a aba enquanto ela permanece no Meet.
3. Se for necessário autorizar o microfone, abra **Dispositivos de áudio** na própria barra. A gravação inclui a trilha do microfone. O áudio local fica pausado enquanto o Meet mostra o microfone desligado ou o estado fica indisponível.
4. Acompanhe a prévia visual em **Transcrição ao vivo**. Na tela de entrada, a extensão prepara o Turbo usando silêncio gerado localmente. A captura começa após o início da gravação. A prévia usa uma janela curta do Turbo a cada começo de voz após uma pausa, mantendo as falas anteriores na barra. A extensão usa os horários das palavras para ajustar os cortes. A revisão das falas mais longas aguarda uma pausa maior ou retoma a fila após 45 segundos, para dar prioridade à próxima prévia sem perder as mais antigas. Se o processamento acumular mais de 36 segundos de atraso, a prévia retoma a partir do áudio mais recente. O áudio dos últimos 90 segundos fica disponível para as revisões pendentes. Ao clicar em **Finalizar e revisar** ou sair da chamada, o Turbo processa a gravação completa com janelas longas e abre a revisão, com texto selecionável. Mantenha essa aba aberta durante o processamento.
5. Clique no horário de uma fala para ouvir o áudio daquele ponto. O player oferece as trilhas separadas quando elas estão disponíveis. Clique no nome para corrigir a atribuição. A seção **Participantes** apresenta uma estimativa do tempo de fala identificado.
6. Use **Editar texto** na fala para corrigir palavras. **Reprocessar com Turbo** revisa só aquela faixa de tempo, com alguns segundos de contexto. Compare a sugestão com o texto atual e aplique se ela corresponder ao áudio. Você pode cancelar o processamento.
7. Use **Comparar próximos 3 trechos** para analisar em lote. A extensão compara a sugestão do Turbo com o texto salvo e marca divergências. Reuniões antigas que preservam a primeira leitura do Small continuam mostrando essa referência.

O Turbo usa WebGPU quando o Chrome disponibiliza um adaptador de hardware compatível. Se houver uma falha nessa execução, ele tenta pelo processador local, que pode levar mais tempo. O modelo já está no pacote e os dois modos funcionam sem conexão de rede.

## Glossário

Dentro de **Editar texto**, use **Consultar glossário** para pesquisar nomes, siglas e gírias e inserir uma grafia. A opção **Dicionário PT-BR** usa a base ortográfica VERO incluída no pacote. O catálogo tem expressões mineiras e paulistas e as etiquetas indicam regiões onde há usos conhecidos.

[Fontes e licenças do glossário](GLOSSARIO-FONTES.md)

## IA da reunião com seu provedor

Abra **IA da reunião** em uma transcrição pronta. Escolha Ollama, LM Studio, OpenAI ou um endpoint compatível, informe o modelo e, quando necessária, a chave do provedor. Você pode pedir um resumo, decisões, tarefas, destaques, um roteiro de slides ou fazer sua própria pergunta.

O texto sai do computador somente se você escolher uma API externa e confirmar o envio. A extensão pede permissão do Chrome para o destino selecionado. A chave permanece apenas na aba. Ollama e LM Studio exigem o servidor e o modelo instalados no computador. O recurso trabalha com o texto da reunião e não envia as trilhas de áudio.

[Ollama](https://docs.ollama.com/openai) · [LM Studio](https://lmstudio.ai/docs/developer/openai-compat) · [OpenAI](https://platform.openai.com/docs/api-reference/chat/create)

## Identificação e armazenamento

- Os nomes são associados pelo indicador de fala disponível na interface do Meet. Sinais ausentes ou ambíguos podem deixar trechos como **A identificar**. Isso pode acontecer quando falas se sobrepõem, quando cartões ficam fora da interface, ou quando o Meet muda o layout.
- O idioma do motor nesta versão é português. Fala rápida, gírias e ruído podem afetar o texto. O tempo de processamento depende da duração da gravação e do computador.
- O áudio local usa cerca de 115 MB por hora por trilha, até 230 MB por hora com a aba e o microfone. O limite de uma gravação é de duas horas. Em **Minhas reuniões**, use **Excluir reunião** para apagar o áudio e a transcrição do perfil.
- Veja a [avaliação de fala rápida](BENCHMARK-V04.md), a [comparação da v0.2](BENCHMARK.md) e os [resultados de WebGPU](APERFEICOAMENTO.md).

## Componentes distribuídos

- [Whisper Large-v3 Turbo](https://huggingface.co/openai/whisper-large-v3-turbo) da OpenAI, na [conversão ONNX Q4 com tempos por palavra](https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped/tree/b3f77bf9a8c4d5ea3415827033d1ffea7955fd9a). O grafo do encoder aceita janelas de comprimentos variáveis usando os pesos originais. Licença em `models/whisper-turbo/`.
- [Silero VAD 6.2.3](https://github.com/snakers4/silero-vad/tree/5cd7945676eb32225748052e2e6a0580e4686a08). Licença em `models/silero-vad/`.
- [Transformers.js 3.8.1](https://github.com/huggingface/transformers.js) e [ONNX Runtime Web](https://github.com/microsoft/onnxruntime). Licenças e avisos em `vendor/`.
- Planeta de [upaiva.dev](https://upaiva.dev), animado com GSAP local, e ícone de áudio fornecido pelo autor. Os avisos do GSAP e da fonte Inter estão em `brand-assets/`.
