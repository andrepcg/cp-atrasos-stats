import { PageHeader } from '../components/PageHeader.tsx';
import { Notice } from '../components/states.tsx';
import { usePageTitle } from '../lib/hooks.ts';

export function Component() {
	usePageTitle('Estações');
	return (
		<div className="page">
			<PageHeader title={'Estações'} />
			<Notice>Esta página está em construção.</Notice>
		</div>
	);
}
