# Fala rápida em português brasileiro

Small e Large-v3 Turbo transcreveram os mesmos 26 clipes de fala espontânea. A amostra soma 363 palavras de referência e vai de 3,57 a 6,64 palavras por segundo. Os 18 clipes de MuPe cobrem 18 vozes nascidas em 15 estados, com dois clipes de Minas Gerais e três de São Paulo. Os oito clipes de CORAA complementam essa amostra com quatro trechos do C-ORAL-BRASIL (Minas Gerais) e quatro do SP2010 (capital paulista). [MuPe Life Stories](https://aclanthology.org/2025.coling-main.407/) · [CORAA](https://link.springer.com/article/10.1007/s10579-022-09621-4)

| Recorte | Clipes | Palavras | Small | Turbo |
| --- | ---: | ---: | ---: | ---: |
| Amostra completa | 26 | 363 | 37,2% | 22,3% |
| MuPe, amostra completa | 18 | 249 | 33,3% | 17,7% |
| MuPe, nascidos em Minas Gerais | 2 | 30 | 60,0% | 30,0% |
| MuPe, nascidos em São Paulo | 3 | 47 | 29,8% | 17,0% |
| CORAA, Minas Gerais | 4 | 50 | 58,0% | 44,0% |
| CORAA, capital paulista | 4 | 64 | 35,9% | 23,4% |

As porcentagens indicam a taxa de erro de palavras (WER), calculada somando substituições, omissões e inserções e dividindo pelo total de palavras de referência. A comparação lexical preservou os acentos e desconsiderou a pontuação e as maiúsculas. No total, o Small omitiu 57 palavras e o Turbo omitiu 50. Os textos divergiram em 23 dos 26 clipes. Na extensão, uma divergência sinaliza um trecho para ouvir e revisar.

A medição rodou localmente em `whisper.cpp` 1.8.4, em português, por CPU com seis threads e modelos Q8_0. A extensão usa conversões ONNX, então esses valores descrevem os modelos nessa configuração do teste. O recorte por estado do MuPe usa o local de nascimento informado pelo corpus. O interior paulista carece de uma medição própria nesta amostra.

## Piloto de fala desacelerada

Repetimos a análise do Turbo nos mesmos 26 clipes com o filtro `atempo=0.85` do FFmpeg. O piloto reduziu as omissões de 50 para 43 e aumentou as substituições de 24 para 36. A taxa total passou de 22,3% para 23,7%. A velocidade original segue como padrão. [Filtro atempo](https://ffmpeg.org/ffmpeg-filters.html#atempo)
