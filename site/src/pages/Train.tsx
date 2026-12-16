import { useParams } from 'react-router';
import { PageHeader } from '../components/PageHeader.tsx';
import { Notice } from '../components/states.tsx';
import { usePageTitle } from '../lib/hooks.ts';

export function Component() {
	const { n = '' } = useParams();
	usePageTitle(`Comboio ${n}`);
	return (
		<div className="page">
			<PageHeader title={`Comboio ${n}`} />
			<Notice>Esta página está em construção.</Notice>
		</div>
	);
}
