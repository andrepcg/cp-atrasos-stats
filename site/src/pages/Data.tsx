import type { ReactNode } from 'react';
import { MIN_SAMPLE, type MetaFile } from '@cp/shared';
import { DayTable } from '../components/data/DayTable.tsx';
import { COLUMN_DOCS, REPO, STATIONS_CSV, STOPS_PARQUET, TRIPS_PARQUET } from '../components/data/files.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { Line, Section } from '../components/Section.tsx';
import { Loading, LoadError, Notice } from '../components/states.tsx';
import { useMeta } from '../lib/data.ts';
import { formatDate, plural } from '../lib/format.ts';
import { usePageTitle } from '../lib/hooks.ts';

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
	<a href={href} className="link" rel="noreferrer">
		{children}
	</a>
);

export function Component() {
	usePageTitle('Dados');
	const meta = useMeta();
	const empty = meta.status === 'missing' || meta.data?.firstDate === null;
	return (
		<div className="page">
			<PageHeader title="Dados">
				<p>
					Tudo o que este site mostra pode ser descarregado, sem registo, e usado livremente com indicação da fonte. Aqui estão os ficheiros e a
					forma como os atrasos são medidos.
				</p>
			</PageHeader>
			{meta.status === 'error' ? (
				<LoadError />
			) : !empty && !meta.data ? (
				<Loading className="h-[70vh]" />
			) : (
				<Line>
					<Downloads meta={empty ? null : meta.data} />
					<Method />
					<Definitions />
					<Limits />
					<Licence />
				</Line>
			)}
		</div>
	);
}

const ARCHIVE = [
	{
		href: TRIPS_PARQUET,
		file: 'trips.parquet',
		title: 'Todas as viagens',
		text: 'Uma linha por comboio e dia: serviço, percurso, horário, estado e atraso à chegada.',
	},
	{
		href: STOPS_PARQUET,
		file: 'stops.parquet',
		title: 'Todas as paragens',
		text: 'Uma linha por comboio, dia e estação: horário previsto, atraso à chegada e à partida.',
	},
	{
		href: STATIONS_CSV,
		file: 'stations.csv',
		title: 'Estações',
		text: 'Código, nome e coordenadas de cada estação.',
	},
];

/** `meta` is null while the archive is empty. Demo data has no public files, so none are offered. */
function Downloads({ meta }: { meta: MetaFile | null }) {
	const files = meta !== null && !meta.synthetic;
	return (
		<>
			<Section
				id="arquivo"
				title="Arquivo completo"
				finding={
					<>
						{meta && (
							<p>
								{plural(meta.trips, 'viagem', 'viagens')} e {plural(meta.stopObservations, 'paragem', 'paragens')}, de {formatDate(meta.firstDate!)} a{' '}
								{formatDate(meta.lastDate!)}.
							</p>
						)}
						<p className="mt-3">
							<Out href={COLUMN_DOCS}>
								<span className="font-semibold text-ink">O que significa cada coluna</span>
							</Out>
							, com exemplos em SQL e Python.
						</p>
					</>
				}
			>
				{!files && (
					<Notice title={meta ? 'Dados de demonstração' : 'A recolha começou'}>
						{meta
							? 'Esta versão do site usa dados fictícios. Não há ficheiros para descarregar.'
							: 'Os ficheiros ficam disponíveis quando terminar o primeiro dia completo.'}
					</Notice>
				)}
				<ul className="border-t-4 border-rule-strong">
					{ARCHIVE.map((a) => (
						<li key={a.file} className="grid gap-x-8 gap-y-3 border-b border-rule py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
							<div>
								<h3 className="sign text-xl">{a.title}</h3>
								<p className="mt-1 max-w-prose text-ink-2">{a.text}</p>
							</div>
							{files ? (
								<a
									href={a.href}
									rel="noreferrer"
									className="control inline-flex items-center justify-center gap-2 px-5 font-semibold hover:bg-paper-2"
								>
									<svg viewBox="0 0 16 16" aria-hidden className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
										<path d="M8 1.5v9M4 7l4 4 4-4M2 14.5h12" />
									</svg>
									{a.file}
								</a>
							) : (
								<span className="tabular text-ink-2">{a.file}</span>
							)}
						</li>
					))}
				</ul>
				<p className="max-w-prose text-sm text-ink-2">
					O formato Parquet abre diretamente no DuckDB, no pandas ou no R e é atualizado todas as madrugadas. Para abrir numa folha de cálculo, é
					mais simples usar os ficheiros de cada dia.
				</p>
			</Section>
			{meta && (
				<Section
					id="dias"
					title="Dia a dia"
					finding={
						<>
							<p>
								Ficheiros CSV: viagens, paragens e estado da rede ao longo do dia. Os que terminam em .gz estão comprimidos.
							</p>
							{files && <p className="mt-3">Se o CSV abrir no navegador em vez de ser descarregado, use «Guardar como».</p>}
						</>
					}
				>
					<DayTable days={meta.days} files={files} />
				</Section>
			)}
		</>
	);
}

function Method() {
	return (
		<Section id="metodo" title="Como se mede" finding={<p>Os atrasos são os que a CP comunica. Este site regista-os e faz as contas.</p>}>
			<ol className="border-t border-rule-strong">
				{[
					[
						'Horário e atraso em cada paragem',
						'Vêm da API pública que serve o site da CP. Cada comboio é consultado uma vez, pouco depois de chegar ao destino, com o atraso em todas as estações onde parou.',
					],
					[
						'Comboios em circulação e supressões',
						'Vêm do comboios.live, consultado de 10 em 10 minutos. É daqui que saem a faixa «agora» da página inicial e o estado da rede ao longo do dia. Quando falha, usam-se os quadros de 18 estações da CP, por onde passam quase todos os comboios.',
					],
					[
						'Publicação',
						'De madrugada, o dia anterior é exportado para ficheiros abertos e as estatísticas do site são recalculadas a partir deles.',
					],
				].map(([title, text], i) => (
					<li key={title} className="grid grid-cols-[1.75rem_minmax(0,1fr)] border-b border-rule py-4">
						<span aria-hidden className="sign pt-px text-xl">
							{i + 1}
						</span>
						<div>
							<h3 className="sign text-xl">{title}</h3>
							<p className="mt-1 max-w-prose">{text}</p>
						</div>
					</li>
				))}
			</ol>
		</Section>
	);
}

const DEFINITIONS: [term: string, text: string][] = [
	['A horas, ou pontual', 'Chegou ao destino com menos de 5 minutos de atraso. Nas páginas das estações conta a chegada a essa estação ou, na origem, a partida.'],
	['Pontualidade', 'Comboios a horas a dividir pelos comboios com atraso medido. Os suprimidos e os que não têm tempo real ficam de fora.'],
	['Atraso médio e mediano', 'Na média, poucos atrasos muito grandes pesam bastante. A mediana é o valor do meio: metade dos comboios atrasou-se menos.'],
	['Suprimido', 'Comboio que foi dado como cancelado. Conta-se à parte e não entra nas médias de atraso.'],
	[
		'Sem tempo real',
		'Comboio que estava no horário, mas de que nunca houve informação em tempo real. Não se sabe se circulou nem com que atraso, por isso não conta como pontual, atrasado ou suprimido.',
	],
	['Poucas medições', `Comboios, estações e rotas com menos de ${MIN_SAMPLE} medições aparecem sem percentagem e fora das classificações.`],
	['Dia', 'Cada comboio conta no dia em que partiu, mesmo que chegue depois da meia-noite. O estado da rede vai das 4h às 4h do dia seguinte, hora de Lisboa.'],
];

const Terms = ({ list }: { list: [string, string][] }) => (
	<dl className="border-t border-rule-strong">
		{list.map(([term, text]) => (
			<div key={term} className="grid gap-x-8 gap-y-1 border-b border-rule py-4 md:grid-cols-[13rem_minmax(0,1fr)]">
				<dt className="font-semibold">{term}</dt>
				<dd className="max-w-prose">{text}</dd>
			</div>
		))}
	</dl>
);

const Definitions = () => (
	<Section id="definicoes" title="Definições">
		<Terms list={DEFINITIONS} />
	</Section>
);

const LIMITS: [string, string][] = [
	['Minutos inteiros', 'A CP indica os atrasos em minutos. Um atraso de 4 minutos e 50 segundos aparece como 4 minutos.'],
	[
		'Previsões',
		'Enquanto um comboio não termina, os atrasos nas paragens que faltam são previsões. Por isso, as estatísticas das estações só contam comboios que a CP deu como terminados. Os ficheiros de paragens incluem todos.',
	],
	['Falhas de recolha', 'Se a recolha parar, o dia fica assinalado como «recolha incompleta» ou «sem dados». Nunca é contado como um dia sem atrasos.'],
	['Sem passado', 'Não é possível consultar dias anteriores na CP. O que aconteceu antes do início da recolha, ou durante uma falha, não se recupera.'],
];

const Limits = () => (
	<Section id="limitacoes" title="Limitações" finding={<p>O que estes números não dizem, ou podem dizer mal.</p>}>
		<Terms list={LIMITS} />
	</Section>
);

const Licence = () => (
	<Section id="licenca" title="Licença e créditos">
		<div className="max-w-prose space-y-4">
			<p>
				<strong className="font-semibold">Dados:</strong> <Out href="https://creativecommons.org/licenses/by/4.0/deed.pt">CC BY 4.0</Out>. Podem ser
				usados e alterados, também para fins comerciais, desde que se indique a fonte.
			</p>
			<p>
				<strong className="font-semibold">Código:</strong> <Out href={`${REPO}/blob/main/LICENSE`}>MIT</Out>, no{' '}
				<Out href={REPO}>repositório do projeto</Out>. É também o sítio certo para comunicar erros.
			</p>
			<p>
				Este projeto deve muito a <Out href="https://github.com/joaodcp">joaodcp</Out>, autor do{' '}
				<Out href="https://comboios.live">comboios.live</Out> e do <Out href="https://github.com/joaodcp/cp-rt-worker">cp-rt-worker</Out>.
			</p>
			<p>É um projeto independente e não oficial, sem qualquer ligação à CP – Comboios de Portugal.</p>
		</div>
	</Section>
);
