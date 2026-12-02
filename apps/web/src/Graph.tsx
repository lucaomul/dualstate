import { Background, Controls, ReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { Impact } from '../../../packages/shared/src/index';

export default function Graph({ impact, open }: { impact: Impact; open: (path: string) => void }) {
  const groups = new Map<number, string[]>();
  const changed = new Set(impact.changed);
  const known = new Set([...impact.changed, ...impact.affected.map(item => item.path)]);
  const dependencies = [...new Set(impact.edges.filter(edge => changed.has(edge.from) && !known.has(edge.to))
    .map(edge => edge.to))];
  const entries = [...impact.changed.map(path => ({ path, distance: 0 })), ...impact.affected,
    ...dependencies.map(path => ({ path, distance: -1 }))].slice(0, 60);
  for (const { path, distance } of entries) {
    const group = groups.get(distance) ?? [];
    group.push(path);
    groups.set(distance, group);
  }
  const nodes = [...groups].flatMap(([distance, paths]) => paths.map((path, index) => ({
    id: path, position: { x: distance * 240, y: index * 64 },
    data: { label: path.split('/').at(-1) }, ariaLabel: path, className: distance === 0 ? 'changed-node' : distance < 0 ? 'dependency-node' : '',
  })));
  const visible = new Set(nodes.map(node => node.id));
  const edges = impact.edges.filter(edge => visible.has(edge.from) && visible.has(edge.to))
    .map(edge => ({ id: JSON.stringify(edge), source: edge.from, target: edge.to }));
  if (!nodes.length) return <p className="muted">No changed modules to map.</p>;
  return <div className="graph"><ReactFlow key={nodes.map(node => node.id).join('|')} colorMode="dark" nodes={nodes} edges={edges}
    fitView fitViewOptions={{ maxZoom: 1, padding: 0.18 }} minZoom={0.1} nodesDraggable={false} nodesConnectable={false}
    onNodeClick={(_event, node) => open(node.id)} onNodeDoubleClick={(_event, node) => open(node.id)}
    onKeyDown={event => {
      if (event.key !== 'Enter') return;
      const node = (event.target as HTMLElement).closest<HTMLElement>('[data-id]');
      if (node?.dataset.id && visible.has(node.dataset.id)) open(node.dataset.id);
    }}>
    <Background gap={20} /><Controls showInteractive={false} />
  </ReactFlow></div>;
}
