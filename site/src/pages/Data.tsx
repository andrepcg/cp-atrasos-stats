import { PageHeader } from '../components/PageHeader.tsx';
import { Notice } from '../components/states.tsx';
import { usePageTitle } from '../lib/hooks.ts';

export function Component() {
	usePageTitle('Dados e método');
	return (
		<div className="page">
			<PageHeader title={'Dados e método'} />
			<Notice>Esta página está em construção.</Notice>
		</div>
	);
}
