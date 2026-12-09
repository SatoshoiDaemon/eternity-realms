import { createRoot, type Root } from 'react-dom/client';
import { recordPerformanceEvent } from './performance/runtime-metrics';

export async function bootstrapGame(root: HTMLElement | null): Promise<Root> {
  recordPerformanceEvent('bootstrap.start');
  if (!root) {
    throw new Error('App root element #root was not found.');
  }
  recordPerformanceEvent('startup.core-import.begin');
  recordPerformanceEvent('sqlite.repository-open.start');
  const repositoryTask = import('./persistence/open-capacitor-repository')
    .then(({ openCapacitorRepository }) => openCapacitorRepository())
    .then((repository) => {
      recordPerformanceEvent('sqlite.repository-open.ready');
      return repository;
    });
  const applicationTask = import('./app/GameApp');
  const [repository, { GameApp }] = await Promise.all([repositoryTask, applicationTask]);
  recordPerformanceEvent('startup.core-import.ready');
  const application = createRoot(root);
  application.render(<GameApp repository={repository} />);
  recordPerformanceEvent('react.root-render.requested');
  return application;
}
