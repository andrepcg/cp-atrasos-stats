import { PageHeader } from '../components/PageHeader.tsx';
import { Notice } from '../components/states.tsx';
import { usePageTitle } from '../lib/hooks.ts';

export function Component() {
	usePageTitle('Rotas');
	return (
		<div className="page">
			<PageHeader title={'Rotas'} />
			<Notice>Esta página está em construção.</Notice>
		</div>
	);
}
