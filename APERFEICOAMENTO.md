# Fala Local 0.3.0 — qualidade de reconhecimento

## WebGPU medido no Chrome

O teste usou a mesma gravação sintética, o mesmo intervalo de quatro segundos e os mesmos pesos Turbo ONNX Q4 nos dois modos. O tempo inclui carregar o modelo e produzir os horários das palavras. Cada execução abriu um worker novo. O Chrome de teste usou a GPU AMD disponível nesta máquina, sem alterar configurações do navegador pessoal.

| Execução | WebGPU | CPU/WASM |
| --- | ---: | ---: |
| 1 | 34,3 s | 117,5 s |
| 2 | 45,8 s | 142,3 s |
| Média | **40,1 s** | **129,9 s** |

Nesse recorte, o WebGPU foi cerca de **3,2 vezes mais rápido**. As quatro execuções devolveram o mesmo texto, com “sexta” no lugar de “cesta”, e ficaram sem requisições externas observadas. Esses tempos descrevem este clipe e este computador. [Guia do WebGPU](https://huggingface.co/docs/transformers.js/main/en/guides/webgpu)

## Fluxo de revisão

O Whisper Small gera a transcrição inicial. Na revisão, o Turbo pode receber a trilha correspondente à fala e até três segundos de contexto de cada lado. O worker usa os horários das palavras para devolver uma sugestão do intervalo escolhido. Em gravações antigas sem trilhas separadas, usa o áudio salvo da reunião.

O texto salvo continua disponível enquanto a extensão reprocessa. Use o horário para ouvir a fala e aplique a sugestão se ela corresponder ao áudio. A revisão manual serve também para manter gírias, contrações e nomes próprios na forma que você ouviu.

## Experimentos com maior prioridade

| Experimento | Como avaliar |
| --- | --- |
| **Glossário local de nomes e siglas** | Usar termos curtos como contexto num piloto com whisper.cpp ou faster-whisper. Medir o acerto dos termos e contar inserções indevidas em áudios onde eles não foram ditos. [Prompt do whisper.cpp](https://github.com/ggml-org/whisper.cpp/blob/master/examples/cli/README.md) · [Hotwords do faster-whisper](https://github.com/SYSTRAN/faster-whisper/blob/master/faster_whisper/transcribe.py) |
| **Sinalizar trechos para escuta** | Comparar Small e Turbo em amostras rotuladas. Verificar se divergências e palavras com pouco apoio no áudio ajudam a localizar erros. Se os horários forem imprecisos, testar alinhamento em português com WhisperX. Avaliar os horários e o texto com métricas separadas. [Alinhamento em português no WhisperX](https://github.com/m-bain/whisperX/blob/main/whisperx/alignment.py) |
| **Reduzir ruído em uma cópia da trilha** | Comparar áudio original e áudio tratado com DeepFilterNet em clipes com ventilador, digitação e fala baixa. Conferir se consoantes e palavras curtas continuam audíveis. Manter a gravação original disponível para revisão. [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) |
| **Comparar um reconhecedor diferente** | Testar Parakeet TDT v3 com o mesmo conjunto brasileiro. A documentação informa que o treinamento usa português europeu, então a validação de gírias, sotaques e fala rápida precisa ser feita nas nossas amostras. [Ficha do Parakeet](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) |

## Como medir uma próxima versão

Combine fala espontânea mineira do C-ORAL-BRASIL, sotaques variados do MuPe e chamadas simuladas com participantes que concordem com a gravação. Reserve falantes novos para o teste final. Separe por fala rápida, palavras encavaladas, ruído, interrupções e gírias. Conte substituições, omissões e inserções, inclusive em intervalos sem fala. Registre também o acerto literal de gírias e nomes, o tempo e a memória. [C-ORAL-BRASIL](https://c-oral-brasil.org/projeto.php) · [MuPe](https://aclanthology.org/2025.coling-main.407/) · [JiWER](https://github.com/jitsi/jiwer)
