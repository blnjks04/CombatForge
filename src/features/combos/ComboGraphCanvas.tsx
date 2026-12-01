import { useCallback, useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  type Connection,
  type NodeChangeset,
  type EdgeChangeset,
} from '@xyflow/react';
import { COMBO_INPUT_META } from '../../lib/constants';
import { notify } from '../../lib/notify';
import { useActiveEnemy, useCombatStore } from '../../store/useCombatStore';
import type { ComboInput, WeaponArchetype } from '../../types/combat';
import { ComboEdge, type ComboFlowEdge } from './ComboEdge';
import { MoveNode, type MoveFlowNode } from './MoveNode';
import { EdgeLabelLayout, EdgeLabelLayoutContext } from './edgeLabelLayout';
import { buildFlowEdges, buildFlowNodes } from './flowModel';

const nodeTypes = { move: MoveNode };
const edgeTypes = { combo: ComboEdge };
const st = () => useCombatStore.getState();

export interface ComboGraphCanvasProps {
  weapon: WeaponArchetype;
  routeMoveIds: string[];
  linkInput: ComboInput;
  selectedEdgeId: string | null;
  onSelectEdge: (linkId: string | null) => void;
}

/**
 * Controlled React Flow view of one weapon's combo graph. Nodes and edges are rebuilt
 * from the store on every change, so undo / redo is reflected immediately. Only the
 * measured node sizes are kept locally (React Flow needs them in controlled mode).
 */
export function ComboGraphCanvas({ weapon, routeMoveIds, linkInput, selectedEdgeId, onSelectEdge }: ComboGraphCanvasProps) {
  const activeMoveId = useCombatStore((s) => s.project.activeMoveId);
  const player = useCombatStore((s) => s.project.player);
  const enemy = useActiveEnemy();
  const feelOptions = useCombatStore((s) => s.project.feelOptions);
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  // edge labels of this graph report their boxes here and get nudged apart when they would overlap
  const [labelLayout] = useState(() => new EdgeLabelLayout());

  const selectEdge = useCallback((id: string) => onSelectEdge(id), [onSelectEdge]);

  const opts = useMemo(
    () => ({ activeMoveId, routeMoveIds, selectedEdgeId, measured, ctx: { enemy, player }, onSelectEdge: selectEdge, feel: feelOptions }),
    [activeMoveId, routeMoveIds, selectedEdgeId, measured, enemy, player, selectEdge, feelOptions],
  );
  const nodes = useMemo(() => buildFlowNodes(weapon, opts), [weapon, opts]);
  const edges = useMemo(() => buildFlowEdges(weapon, opts), [weapon, opts]);

  const onNodesChange = useCallback((changes: NodeChangeset<MoveFlowNode>) => {
    let dims: Record<string, { width: number; height: number }> | null = null;
    for (const c of changes.toArray()) {
      if (c.type === 'dimensions' && c.dimensions) {
        (dims ??= {})[c.id] = { width: c.dimensions.width, height: c.dimensions.height };
      } else if (c.type === 'position' && c.position) {
        // Inside a drag the store batch (begin/endBatch) turns all of these into ONE undo step.
        st().setMoveGraphPosition(c.id, c.position);
      }
    }
    if (dims) {
      const update = dims;
      setMeasured((prev) => {
        const changed = Object.entries(update).some(
          ([id, d]) => prev[id]?.width !== d.width || prev[id]?.height !== d.height,
        );
        return changed ? { ...prev, ...update } : prev;
      });
    }
  }, []);

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<ComboFlowEdge>) => {
      for (const c of changes.toArray()) {
        if (c.type === 'select' && c.selected) onSelectEdge(c.id);
      }
    },
    [onSelectEdge],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      const id = st().addComboLink(conn.source, conn.target, linkInput);
      if (id) onSelectEdge(id);
      else notify('warning', '이미 같은 입력의 링크가 있습니다', `${COMBO_INPUT_META[linkInput].label} 입력으로 같은 대상에 연결된 링크가 존재합니다.`);
    },
    [linkInput, onSelectEdge],
  );

  return (
    <EdgeLabelLayoutContext.Provider value={labelLayout}>
      <ReactFlow<MoveFlowNode, ComboFlowEdge>
        className="cf-flow"
        forceColorMode="dark"
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStart={() => st().beginBatch('Move graph node')}
        onNodeDragStop={() => st().endBatch()}
        onNodeClick={(_, node) => st().selectMove(node.id)}
        onNodeDoubleClick={(_, node) => {
          st().selectMove(node.id);
          st().setActiveTab('studio');
        }}
        onEdgeClick={(_, edge) => onSelectEdge(edge.id)}
        onPaneClick={() => onSelectEdge(null)}
        deleteKeyCode={null}
        elevateEdgesOnSelect={false}
        multiSelectionKeyCode={null}
        selectionKeyCode={null}
        connectionLineStyle={{ stroke: COMBO_INPUT_META[linkInput].color, strokeWidth: 2.5 }}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1.1 }}
        minZoom={0.2}
        maxZoom={2}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#263043" bgColor="#0b0f16" />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          bgColor="#06080c"
          maskColor="rgba(11,15,22,0.72)"
          nodeColor={(n) => (n.id === activeMoveId ? '#f97316' : (n.data as { routeSteps?: number[] }).routeSteps?.length ? '#c2410c' : '#36435c')}
          nodeStrokeColor="transparent"
          nodeBorderRadius={4}
        />
      </ReactFlow>
    </EdgeLabelLayoutContext.Provider>
  );
}
