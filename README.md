# CP Atrasos

Estatísticas de atrasos dos comboios da CP: quando, onde e em que comboios acontecem.
Site: <https://atrasos.andrepcg.ovh>. Dados abertos na pasta [`data/`](data/README.md).

> Projeto independente, sem qualquer ligação à CP - Comboios de Portugal.

*In English: this project records the delays of Portuguese trains every minute, archives them
as open CSV files in this repository and publishes a dashboard. It is unofficial and not
affiliated with CP. Column names are in English; see [`data/README.md`](data/README.md).*

## Como funciona

```mermaid
flowchart LR
    CP[Tempo real da CP] -->|a cada minuto| W[Cloudflare Worker]
    W --> D1[(D1, últimos dias)]
    D1 -->|exportação| G[data/ neste repositório]
    G -->|agregação| S[Site estático]
    W -->|/api/today| S
```

- `worker/`: recolha a cada minuto, API e alojamento do site
- `pipeline/`: exportação para CSV e agregações com DuckDB
- `site/`: o painel (React, ECharts)
- `shared/`: formatos de dados e definições comuns
- `data/`: o arquivo público

## Definições

- **Pontual**: chega ao destino com menos de 5 minutos de atraso.
- **Suprimido**: comboio que a CP deu como cancelado. Não entra nas médias de atraso.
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
preencha as credenciais. Esse ficheiro nunca deve entrar no git.

## Créditos

A forma de consultar o tempo real da CP vem de
[joaodcp/cp-rt-worker](https://github.com/joaodcp/cp-rt-worker), do autor de
[comboios.live](https://comboios.live).

## Licença

Código: [MIT](LICENSE). Dados: [CC BY 4.0](data/LICENSE).
