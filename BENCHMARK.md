# Fala Local 0.2.0 — comparação de reconhecimento

## Pequena amostra em português brasileiro

Comparei Whisper Small e Whisper Large-v3 Turbo localmente no mesmo Windows, com whisper.cpp v1.8.4, ambos Q8_0, seis threads de CPU e idioma português. Os mesmos arquivos foram usados para ambos. A taxa de erro de palavras soma substituições, omissões e inserções e divide pelo número de palavras de referência. A comparação ignora pontuação e capitalização e mantém diferenças lexicais como “cê” e “você”.

- **Fala espontânea.** Oito trechos do conjunto de teste do CORAA-MUPE-ASR, com pessoas nascidas em sete estados e dois falantes de Minas Gerais. Ritmo aproximado de 3,6 a 5,4 palavras por segundo. O conjunto é uma amostra de conveniência. [Artigo e dados do MuPe](https://aclanthology.org/2025.coling-main.407/)
- **Fala coloquial sintética.** Três trechos com expressões como “bora”, “dá um salve”, “uai”, “cê” e “tá”. As palavras marcadas foram conferidas pela forma escrita exata. Os trechos sintéticos testam vocabulário e ritmo.

| Medida | Whisper Small | Whisper Large-v3 Turbo |
| --- | ---: | ---: |
| Fala espontânea, erros em 121 palavras de referência | 23 (19,0%) | 13 (10,7%) |
| Fala sintética, erros em 56 palavras de referência | 5 (8,9%) | 3 (5,4%) |
| Termos coloquiais preservados | 9 de 13 | 10 de 13 |
| Tempo total para os 11 áudios no motor nativo, incluindo carregar o modelo a cada execução | 48 s | 174 s |

No trecho sintético rápido, o Small escreveu “cesta” onde a referência tinha “sexta”. O Turbo acertou “sexta” e preservou “cê” em outro trecho. Os dois normalizaram “bão” e “nóis”. As taxas acima descrevem apenas os clipes selecionados.

## Desempenho da extensão

O pacote usa Whisper Small e Silero no Chrome. A comparação nativa acima mede os dois modelos no mesmo motor. Em um teste separado, os pesos ONNX Q4 do Turbo com marcação por palavra foram executados no Chrome de teste, em WASM com uma thread. Três clipes de 2 a 6 segundos terminaram em aproximadamente 99 a 128 segundos de processamento cada. Com esse tempo, a inclusão do Turbo fica condicionada a um teste com aceleração.

O Silero detectou a fala sintética em volume reduzido e retornou zero eventos de fala para silêncio e zumbido sintético. Um teste contínuo de 38 segundos verificou as repetições esperadas através de uma junção real. As trilhas simultâneas da aba e do microfone também foram verificadas em simulação, com processamento local. A validação com headset físico e layouts do Meet em uma chamada real segue pendente.

[whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.8.4) · [Pesos ONNX do Turbo](https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped)
