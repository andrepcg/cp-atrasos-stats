# Dados

Arquivo público de atrasos dos comboios da CP, recolhido por este projeto. Não é uma fonte
oficial. Licença: [CC BY 4.0](LICENSE).

| Ficheiro | Conteúdo | Uma linha por |
|---|---|---|
| `trips/AAAA/AAAA-MM-DD.csv` | circulações | comboio e dia |
| `stops/AAAA/AAAA-MM-DD.csv.gz` | paragens | comboio, dia e estação |
| `network/AAAA/AAAA-MM-DD.csv.gz` | estado da rede | minuto |
| `stations.csv` | estações | estação |

Formato: CSV (RFC 4180), UTF-8, separador vírgula, primeira linha com os nomes das colunas.
Uma célula vazia significa **sem informação**, nunca zero. Todos os atrasos estão em
**segundos**; valores negativos são adiantamentos. Horas programadas em hora de Lisboa;
colunas `first_seen`, `last_seen` e `ts` em UTC (ISO 8601).

## trips

| Coluna | Tipo | Significado |
|---|---|---|
| `run_date` | data | dia da circulação, segundo a CP |
| `train_number` | inteiro | número do comboio |
| `service_code`, `service_name` | texto | serviço (Alfa Pendular, Regional, …) |
| `origin_code`, `origin_name` | texto | estação de origem |
| `destination_code`, `destination_name` | texto | estação de destino |
| `scheduled_departure` | HH:MM | partida programada da origem |
| `scheduled_arrival` | HH:MM | chegada programada ao destino |
| `status` | texto | último estado conhecido: `COMPLETED` (terminado), `CANCELLED` (suprimido), `UNTRACKED` (sem tempo real) ou um estado intermédio |
| `cancelled` | 0/1 | 1 = suprimido |
| `final_delay_s` | segundos | atraso à chegada ao destino (ver abaixo) |
| `origin_delay_s` | segundos | atraso à partida da origem |
| `max_delay_s` | segundos | maior atraso observado durante a circulação |
| `has_disruptions` | 0/1 | perturbação assinalada pela CP |
| `occupancy` | inteiro | ocupação comunicada, na escala da CP |
| `units` | texto | material circulante, separado por `\|` |
| `stops_total` | inteiro | paragens programadas |
| `stops_observed` | inteiro | paragens com algum atraso comunicado |
| `first_seen`, `last_seen` | data e hora UTC | primeira e última observação nossa |

## stops

| Coluna | Tipo | Significado |
|---|---|---|
| `run_date`, `train_number` | | chave para `trips` |
| `seq` | inteiro | ordem da paragem, a começar em 1 |
| `station_code` | texto | chave para `stations.csv` |
| `scheduled_arrival`, `scheduled_departure` | HH:MM | horário programado |
| `arr_delay_s`, `dep_delay_s` | segundos | atraso à chegada e à partida |
| `platform` | texto | linha |

## network

O dia do ficheiro é o dia de serviço, das 04:00 às 04:00 do dia seguinte (hora de Lisboa).

| Coluna | Tipo | Significado |
|---|---|---|
| `ts` | data e hora UTC | minuto a que a linha se refere; os valores vêm de leituras feitas de 10 em 10 minutos, repetidas até à seguinte |
| `running` | inteiro | comboios em circulação; vazio quando os dados em direto falharam |
| `cancelled` | inteiro | suprimidos até esse minuto |
| `avg_delay_s`, `median_delay_s`, `p90_delay_s`, `max_delay_s` | segundos | atraso dos comboios em circulação |
| `delayed_5m` | inteiro | em circulação com 5 minutos ou mais de atraso; vazio quando os dados em direto falharam |

## stations

`code`, `name`, `lat`, `lon` (WGS 84) e `railways` (códigos de linha separados por `|`).

## Como ler estes números

- **Atraso final** (`final_delay_s`): o atraso à chegada ao destino, se a CP o comunicou;
  caso contrário, o último atraso conhecido. Só existe para comboios dados como concluídos.
- A CP indica horas ao minuto, por isso os atrasos por paragem e o atraso final são minutos
  inteiros, arredondados para baixo e escritos em segundos. `max_delay_s` e os atrasos de
  `network` podem vir com precisão de segundos.
- **Pontual**: chegou ao destino com menos de 5 minutos de atraso. A percentagem calcula-se
  sobre as circulações com atraso final conhecido, não sobre o total.
- **Suprimido**: o comboio foi dado como cancelado. Os suprimidos contam-se à parte e não
  entram nas médias de atraso.
- **Sem tempo real** (`UNTRACKED`): o comboio estava no horário, mas nunca teve informação em
  tempo real. Não sabemos se circulou, por isso não conta como pontual, atrasado ou suprimido.
- Um comboio que ainda circule 10 horas depois da hora prevista de chegada fica sem atraso final.
- Origem: o horário e os atrasos por paragem vêm da API pública usada pelo site da CP, lida uma
  vez por comboio pouco depois da chegada. O estado da rede, as supressões e a ocupação vêm do
  [comboios.live](https://comboios.live).
- Quando o comboios.live falha, o estado da rede e as supressões vêm dos quadros de partidas e
  chegadas de 18 estações da CP, lidos de 10 em 10 minutos. Os atrasos ficam então ao minuto e
  faltam a ocupação e as unidades.
- A recolha pode falhar, e a CP não permite consultar dias passados: o que se perde não volta.
  Um dia com poucos registos em `network` é um dia mal observado, não um dia sem atrasos.
- O comboios.live não indicou comboios entre 2026-12-19 18:16 e 2026-12-21 19:36 UTC, nem a
  partir de 2026-12-21 20:16 UTC. Nesses dias pode haver mais comboios `UNTRACKED` do que o normal.
- O atraso por paragem pode ser uma previsão que nunca foi corrigida pela CP, sobretudo em
  comboios que não chegaram a `COMPLETED`.
- Comboios que passam a meia-noite ficam no dia em que partiram.

## Exemplos

DuckDB, um dia diretamente do GitHub:

```sql
SELECT service_name,
       count(*) AS circulacoes,
       sum(cancelled) AS suprimidos,
       round(avg((final_delay_s < 300)::INT) * 100, 1) AS pontualidade_pct
FROM read_csv('https://raw.githubusercontent.com/andrepcg/cp-atrasos-stats/main/data/trips/2026/2026-12-20.csv')
GROUP BY ALL
ORDER BY pontualidade_pct;
```

Todo o arquivo, depois de clonar o repositório:

```sql
SELECT s.name, round(avg(p.arr_delay_s) / 60, 1) AS atraso_medio_min, count(*) AS chegadas
FROM read_csv('data/stops/*/*.csv.gz') p
JOIN read_csv('data/stations.csv') s ON s.code = p.station_code
WHERE p.arr_delay_s IS NOT NULL
GROUP BY ALL
ORDER BY atraso_medio_min DESC
LIMIT 20;
```

pandas:

```python
import pandas as pd

url = "https://raw.githubusercontent.com/andrepcg/cp-atrasos-stats/main/data/trips/2026/2026-12-20.csv"
trips = pd.read_csv(url, parse_dates=["run_date", "first_seen", "last_seen"])
print(trips.groupby("service_name")["final_delay_s"].median() / 60)
```

Troque a data por uma que exista no arquivo.
