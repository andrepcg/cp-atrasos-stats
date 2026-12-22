# CP Atrasos

Estatísticas de atrasos dos comboios da CP: quando, onde e em que comboios acontecem.
Site: <https://atrasos.andrepcg.ovh>. Dados abertos na pasta [`data/`](data/README.md).

> Projeto independente, sem qualquer ligação à CP - Comboios de Portugal.

*In English: this project continuously records the delays of Portuguese trains, archives them
as open CSV files in this repository and publishes a dashboard. It is unofficial and not
affiliated with CP. Column names are in English; see [`data/README.md`](data/README.md).*

## Como funciona

```mermaid
flowchart LR
    CP[API pública do site da CP] -->|horário e atraso por paragem| W[Cloudflare Worker]
    CP -.->|quadros de 18 estações, se o comboios.live falhar| W
    L[comboios.live] -->|comboios em circulação, supressões| W
    W --> D1[(D1, últimos dias)]
    D1 -->|exportação diária| G[data/ neste repositório]
    G -->|agregação| S[Site estático]
    W -->|/api/today| S
```

- `worker/`: recolha contínua, API e alojamento do site
- `pipeline/`: exportação para CSV e agregações com DuckDB
- `site/`: o painel (React, ECharts)
- `shared/`: formatos de dados e definições comuns
- `data/`: o arquivo público

## Definições

- **Pontual**: chega ao destino com menos de 5 minutos de atraso.
- **Suprimido**: comboio dado como cancelado. Não entra nas médias de atraso.
- **Sem tempo real**: comboio previsto no horário de que nunca houve informação. Conta-se à parte.
- **Dia de serviço**: das 04:00 às 04:00, hora de Lisboa.

O detalhe, incluindo as limitações, está em [`data/README.md`](data/README.md).

## Desenvolvimento

Requer Node 24 ou superior.

```sh
npm ci
npm run synthetic                  # dados fictícios em .synthetic/data
npm run aggregate -w pipeline -- --data ../.synthetic/data --out ../site/public/agg --parquet ../.dataset
npm run dev -w site                # http://localhost:5173
npm run typecheck && npm test
```

Para correr o Worker localmente, copie `worker/.dev.vars.example` para `worker/.dev.vars` e
defina um `EXPORT_TOKEN`. Esse ficheiro nunca deve entrar no git.

## Publicação

- `ci.yml` verifica cada alteração; `deploy.yml` publica o `main`; `daily.yml` exporta os dados
  todas as manhãs, grava-os em `data/` e volta a publicar o site. Corre às 05:23, 08:23 e 12:23
  UTC, porque o GitHub às vezes salta execuções agendadas; as duas últimas não fazem nada se o dia
  já estiver arquivado.
- Se a recolha falhar ou um dia vier incompleto, `daily.yml` termina com erro depois de publicar
  o que houver.
- Segredos do repositório: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` e `EXPORT_TOKEN` (o
  mesmo valor que no Worker). O token da Cloudflare precisa de editar Workers Scripts e D1 na
  conta, e Workers Routes na zona do domínio.

## Créditos

O estado da rede em direto vem do [comboios.live](https://comboios.live), de
[joaodcp](https://github.com/joaodcp), cujo
[cp-rt-worker](https://github.com/joaodcp/cp-rt-worker) foi o ponto de partida deste projeto.

## Licença

Código: [MIT](LICENSE). Dados: [CC BY 4.0](data/LICENSE).
