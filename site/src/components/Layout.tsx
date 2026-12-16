import { useEffect, useRef } from 'react';
import { isRouteErrorResponse, Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigation, useRouteError } from 'react-router';
import { formatDate } from '../lib/format.ts';
import { useMeta } from '../lib/data.ts';
import { setTheme, useTheme } from '../lib/theme.ts';
import { usePageTitle } from '../lib/hooks.ts';
import { Loading } from './states.tsx';

const REPO = 'https://github.com/andrepcg/cp-atrasos-stats';
const NAV = [
	['/', 'Visão geral'],
	['/comboios', 'Comboios'],
	['/estacoes', 'Estações'],
	['/rotas', 'Rotas'],
	['/dados', 'Dados'],
] as const;

/** A station clock whose first five minutes are marked: the limit of "a horas". */
const Clock = () => (
	<svg viewBox="0 0 32 32" aria-hidden className="size-8">
		<circle cx="16" cy="16" r="15" fill="#fff" />
		<path d="M16 16V1a15 15 0 0 1 7.5 2.01Z" fill="#e36a35" />
		<path d="M16 16V5M16 16l5.8 5.8" stroke="#0f1a33" strokeWidth="3" strokeLinecap="round" fill="none" />
	</svg>
);

function ThemeToggle() {
	const dark = useTheme() === 'dark';
	return (
		<button
			type="button"
			onClick={() => setTheme(dark ? 'light' : 'dark')}
			aria-label={dark ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
			title={dark ? 'Tema claro' : 'Tema escuro'}
			className="flex size-11 items-center justify-center rounded-full hover:bg-plate-2"
		>
			<svg viewBox="0 0 24 24" aria-hidden className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
				{dark ? (
					<>
						<circle cx="12" cy="12" r="4" />
						<path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1.1 1.1M17.3 17.3l1.1 1.1M18.4 5.6l-1.1 1.1M6.7 17.3l-1.1 1.1" />
					</>
				) : (
					<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" strokeLinejoin="round" />
				)}
			</svg>
		</button>
	);
}

function Header() {
	return (
		<header className="on-plate bg-plate text-plate-ink">
			<div className="page flex flex-wrap items-center gap-x-8 py-2">
				<Link to="/" className="flex min-h-11 items-center gap-2.5" aria-label="Atrasos, página inicial">
					<Clock />
					<span className="sign text-[1.7rem]">Atrasos</span>
				</Link>
				<nav aria-label="Principal" className="order-last -mx-1 w-full md:order-none md:mx-0 md:w-auto">
					<ul className="flex justify-between md:gap-5">
						{NAV.map(([to, label]) => (
							<li key={to}>
								<NavLink
									to={to}
									end={to === '/'}
									className={({ isActive }) =>
										`flex min-h-11 items-center border-y-4 border-transparent px-1 font-stretch-[85%] font-medium whitespace-nowrap ${isActive ? 'border-b-white!' : 'text-plate-ink-2 hover:text-plate-ink'}`
									}
								>
									{label}
								</NavLink>
							</li>
						))}
					</ul>
				</nav>
				<div className="ml-auto">
					<ThemeToggle />
				</div>
			</div>
		</header>
	);
}

function Footer() {
	const meta = useMeta().data;
	return (
		<footer className="mt-24 border-t-4 border-rule-strong">
			<div className="page grid gap-8 py-10 text-sm text-ink-2 md:grid-cols-[2fr_1fr]">
				<div className="max-w-xl space-y-2">
					<p className="sign text-lg text-ink">Site não oficial</p>
					<p>
						Projeto independente, sem qualquer ligação à CP – Comboios de Portugal. Os atrasos são os que a CP comunica em tempo real,
						registados ao longo do dia. Pode haver falhas e erros.
					</p>
					{meta?.lastDate && <p>Dados até {formatDate(meta.lastDate)}.</p>}
				</div>
				<ul className="space-y-1 md:justify-self-end">
					<li>
						<Link to="/dados" className="link inline-flex min-h-8 items-center text-ink">
							Descarregar os dados e método
						</Link>
					</li>
					<li>
						<a href={REPO} className="link inline-flex min-h-8 items-center text-ink" rel="noreferrer">
							Código no GitHub
						</a>
					</li>
				</ul>
			</div>
		</footer>
	);
}

export function Layout() {
	const meta = useMeta().data;
	const { pathname } = useLocation();
	const main = useRef<HTMLElement>(null);
	const first = useRef(true);
	const loading = useNavigation().state === 'loading';
	useEffect(() => {
		// after a navigation, keyboard and screen reader continue from the new page
		if (first.current) first.current = false;
		else main.current?.focus({ preventScroll: true });
	}, [pathname]);
	return (
		<div className="flex min-h-dvh flex-col">
			<a href="#conteudo" className="sr-only z-20 bg-paper px-4 py-3 font-semibold focus:not-sr-only focus:absolute">
				Saltar para o conteúdo
			</a>
			{meta?.synthetic && (
				<p role="note" className="bg-delay-2 px-4 py-1.5 text-center text-sm font-semibold text-[#05080f]">
					Dados fictícios de demonstração
				</p>
			)}
			<Header />
			<main id="conteudo" ref={main} tabIndex={-1} aria-busy={loading} className="grow">
				<Outlet />
			</main>
			<Footer />
			{/* every full load has the key "default", which would restore another page's position */}
			<ScrollRestoration getKey={(l) => (l.key === 'default' ? l.pathname : l.key)} />
		</div>
	);
}

export const Fallback = () => <Loading className="h-dvh" />;

export function RouteError() {
	const error = useRouteError();
	const notFound = isRouteErrorResponse(error) && error.status === 404;
	usePageTitle(notFound ? 'Página não encontrada' : 'Erro');
	return (
		<div className="flex min-h-dvh flex-col">
			<Header />
			<main className="page grow py-20">
				<h1 className="sign text-4xl md:text-6xl">{notFound ? 'Esta página não existe' : 'Algo falhou ao abrir a página'}</h1>
				<p className="mt-6 text-lg">
					{notFound ? (
						<Link to="/" className="link">
							Voltar à visão geral
						</Link>
					) : (
						<button type="button" className="link" onClick={() => location.reload()}>
							Carregar de novo
						</button>
					)}
				</p>
			</main>
			<Footer />
		</div>
	);
}
