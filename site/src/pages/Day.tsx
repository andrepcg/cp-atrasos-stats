import { useParams } from 'react-router';
import { PageHeader } from '../components/PageHeader.tsx';
import { Notice } from '../components/states.tsx';
import { usePageTitle } from '../lib/hooks.ts';

export function Component() {
	const { data = '' } = useParams();
	usePageTitle(`Dia ${data}`);
	return (
		<div className="page">
			<PageHeader title={`Dia ${data}`} />
			<Notice>Esta página está em construção.</Notice>
		</div>
	);
}
