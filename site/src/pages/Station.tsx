import { useParams } from 'react-router';
import { PageHeader } from '../components/PageHeader.tsx';
import { Notice } from '../components/states.tsx';
import { usePageTitle } from '../lib/hooks.ts';

export function Component() {
	const { code = '' } = useParams();
	usePageTitle(`Estação ${code}`);
	return (
		<div className="page">
			<PageHeader title={`Estação ${code}`} />
			<Notice>Esta página está em construção.</Notice>
		</div>
	);
}
