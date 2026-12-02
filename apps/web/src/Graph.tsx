import { Background, Controls, Position, ReactFlow } from '@xyflow/react';
import { ArrowDownRight, ArrowUpRight, FileCode2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import '@xyflow/react/dist/style.css';
import type { Impact } from '../../../packages/shared/src/index';

export default function Graph({ impact, open, compact = false, theme = 'dark' }: { impact: Impact; open?: (path: string) => void; compact?: boolean; theme?: string }) {
  const [selected, setSelected] = useState('');
  const [showDependencies, setShowDependencies] = useState(true);
  const { nodes, edges } = useMemo(() => {
    const groups = new Map<number, string[]>();
    const changed = new Set(impact.changed);
    const known = new Set([...impact.changed, ...impact.affected.map(item => item.path)]);
    const dependencies = showDependencies ? [...new Set(impact.edges.filter(edge => changed.has(edge.from) && !known.has(edge.to))
      .map(edge => edge.to))] : [];
    const entries = [...impact.changed.map(path => ({ path, distance: 0 })), ...impact.affected,
      ...dependencies.map(path => ({ path, distance: -1 }))].slice(0, 60);
    for (const { path, distance } of entries) {
      const group = groups.get(distance) ?? [];
      group.push(path);
      groups.set(distance, group);
    }
    const nodes = [...groups].flatMap(([distance, paths]) => paths.map((path, index) => ({
      id: path, position: { x: distance * 190, y: (index - (paths.length - 1) / 2) * 55 },
      sourcePosition: Position.Left, targetPosition: Position.Right,
      data: { label: path.split('/').at(-1) }, ariaLabel: path,
      className: distance === 0 ? 'changed-node' : distance < 0 ? 'dependency-node' : '',
    })));
    const visible = new Set(nodes.map(node => node.id));
    const edges = impact.edges.filter(edge => visible.has(edge.from) && visible.has(edge.to))
      .map(edge => ({ id: JSON.stringify(edge), source: edge.from, target: edge.to }));
    return { nodes, edges };
  }, [impact, showDependencies]);

  const focused = nodes.find(node => node.id === selected);
  const module = focused && impact.modules.find(module => module.path === focused.id);
  const feeds = focused ? impact.edges.filter(edge => edge.to === focused.id).map(edge => edge.from) : [];
  const imports = focused ? impact.edges.filter(edge => edge.from === focused.id).map(edge => edge.to) : [];

  if (!nodes.length) return <p className="muted">No changed modules to map.</p>;
  return <div className={compact ? 'impact-graph compact' : 'impact-graph'}>
    {!compact && <div className="graph-toolbar">
      <span className="graph-key"><i /> Changed</span><span className="graph-key downstream"><i /> Affected</span>
      <label className="checkbox"><input type="checkbox" checked={showDependencies}
        onChange={event => setShowDependencies(event.target.checked)} /> Show direct dependencies</label>
    </div>}
    <div className="graph" aria-label="Dependency graph">
      <ReactFlow key={nodes.map(node => node.id).join('|')} colorMode={theme === 'light' ? 'light' : 'dark'} nodes={nodes.map(node => ({ ...node, selected: node.id === selected }))} edges={edges}
        fitView fitViewOptions={{ maxZoom: 1.15, padding: 0.14 }} minZoom={0.1} nodesDraggable={false} nodesConnectable={false}
        onNodeClick={(_event, node) => setSelected(node.id)}
        onNodeDoubleClick={(_event, node) => { if (impact.modules.some(module => module.path === node.id)) open?.(node.id); }}
        onKeyDown={event => {
          if (event.key !== 'Enter') return;
          const node = (event.target as HTMLElement).closest<HTMLElement>('[data-id]');
          if (node?.dataset.id && nodes.some(item => item.id === node.dataset.id)) setSelected(node.dataset.id);
        }}>
        <Background gap={20} /><Controls showInteractive={false} />
      </ReactFlow>
    </div>
    {focused && <div className="graph-inspector">
      <div><FileCode2 size={15} /><strong>{focused.id}</strong></div>
      <span><ArrowUpRight size={14} /> {imports.length} dependencies</span><span><ArrowDownRight size={14} /> {feeds.length} consumers</span>
      {module && open && <button className="link" onClick={() => open(focused.id)}>Open source</button>}
      {!compact && module && <p className="muted">Exports {module.exports.join(', ') || 'none'}</p>}
    </div>}
  </div>;
}
