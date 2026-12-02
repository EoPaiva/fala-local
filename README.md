# Fala Local

Esta branch contém a candidata v0.4.9 para reduzir a espera pela fala completa. A validação dessa candidata no Meet real está pendente. O ZIP da versão estável continua disponível na seção de instalação.

Extensão para acompanhar e revisar a transcrição de reuniões do Google Meet em português. O Whisper Large-v3 Turbo e o Silero processam o áudio no Chrome. A extensão guarda as reuniões no perfil do navegador. A IA para resumos é opcional e usa o provedor que você configurar.

## Instalação

Baixe e extraia o ZIP da [versão v0.4.8](https://github.com/EoPaiva/fala-local/releases/tag/v0.4.8). O pacote inclui os dois arquivos ONNX do Turbo e funciona com os modelos locais. Siga as [instruções de instalação e uso](LEIA-ME.md).

## Desenvolvimento

Para carregar o checkout no Chrome, copie `encoder_model_q4.onnx` e `decoder_model_merged_q4.onnx` do ZIP para `models/whisper-turbo/onnx/`. Os dois arquivos ficam no pacote por excederem o limite por arquivo do GitHub. Depois, carregue a raiz deste repositório em `chrome://extensions`.

Com Node.js 22 ou mais recente, rode `node --test tests/live.test.mjs` para validar a prévia de falas, a junção de janelas e a recuperação após pausas. Os testes usam áudio simulado e dispensam os pesos do modelo.
