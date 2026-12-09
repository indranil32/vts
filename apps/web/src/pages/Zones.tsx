// Zone editor (VTS-004): draw new zones and reshape existing ones on the map.
// Drag a vertex to move it, drag a midpoint handle to insert a vertex, right-click a vertex to remove it.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapContainer, TileLayer, Polygon, Polyline, Marker, Tooltip, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import clsx from 'clsx';
import { Plus, Save, Trash2, X, Undo2 } from 'lucide-react';
import { ZONE_TYPES, type LatLon } from '@vts/shared';
import { api, post, patch } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ZONE_STYLE, human } from '../lib/format';
import { Btn, Field, Pill, inputCls, useToast } from '../components/ui';

const vertexIcon = L.divIcon({ className: '', iconSize: [12, 12], iconAnchor: [6, 6], html: '<div style="width:12px;height:12px;border-radius:2px;background:#f8fafc;border:2px solid #0ea5e9"></div>' });
const midIcon = L.divIcon({ className: '', iconSize: [10, 10], iconAnchor: [5, 5], html: '<div style="width:10px;height:10px;border-radius:50%;background:rgba(14,165,233,.35);border:1px solid #0ea5e9"></div>' });

interface Draft { id?: string; name: string; type: string; polygon: LatLon[]; maxSpeed?: number | null; minDepth?: number | null; pcsBerthCode?: string | null; active: boolean }

function ClickToAdd({ onAdd, enabled }: { onAdd: (p: LatLon) => void; enabled: boolean }) {
  useMapEvents({ click: (e) => { if (enabled) onAdd([+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)]); } });
  return null;
}

export default function Zones() {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const zones = useQuery({ queryKey: ['zones'], queryFn: () => api<any[]>('/zones') });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [history, setHistory] = useState<LatLon[][]>([]);
  const [drawing, setDrawing] = useState(false);
  const editable = can('VTS_SUPERVISOR');
  const center = (me?.centre.center ?? [0.02, 0.09]) as LatLon;

  const setPoly = (p: LatLon[]) => { if (!draft) return; setHistory((h) => [...h.slice(-30), draft.polygon]); setDraft({ ...draft, polygon: p }); };
  const pick = (z: any) => { if (!editable) return; setDrawing(false); setHistory([]); setDraft({ id: z.id, name: z.name, type: z.type, polygon: z.polygon, maxSpeed: z.max_speed, minDepth: z.min_depth, pcsBerthCode: z.pcs_berth_code, active: z.active }); };
  const startNew = () => { setDraft({ name: '', type: 'PRECAUTIONARY', polygon: [], active: true }); setHistory([]); setDrawing(true); };

  const save = useMutation({
    mutationFn: () => {
      const body = { name: draft!.name, type: draft!.type, polygon: draft!.polygon, maxSpeed: draft!.maxSpeed || null, minDepth: draft!.minDepth || null, pcsBerthCode: draft!.pcsBerthCode || null, active: draft!.active };
      return draft!.id ? patch(`/zones/${draft!.id}`, body) : post('/zones', body);
    },
    onSuccess: () => { toast('Zone saved — the traffic engine uses it from the next cycle'); qc.invalidateQueries({ queryKey: ['zones'] }); setDraft(null); setDrawing(false); },
    onError: (e: any) => toast(e.message, 'err'),
  });
  const remove = useMutation({
    mutationFn: () => api(`/zones/${draft!.id}`, { method: 'DELETE' }),
    onSuccess: () => { toast('Zone deleted'); qc.invalidateQueries({ queryKey: ['zones'] }); setDraft(null); },
    onError: (e: any) => toast(e.message, 'err'),
  });

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawing(false); if ((e.ctrlKey || e.metaKey) && e.key === 'z' && history.length && draft) { setDraft({ ...draft, polygon: history[history.length - 1] }); setHistory(history.slice(0, -1)); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [history, draft]);

  const mids = useMemo(() => !draft || draft.polygon.length < 3 || drawing ? [] : draft.polygon.map((p, i) => {
    const q = draft.polygon[(i + 1) % draft.polygon.length];
    return { i, pos: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as LatLon };
  }), [draft, drawing]);
  const others = (zones.data ?? []).filter((z) => z.id !== draft?.id).sort((a, b) => (a.type === 'LAND' ? -1 : 0) - (b.type === 'LAND' ? -1 : 0));
  const valid = !!draft && draft.name.trim().length >= 2 && draft.polygon.length >= 3;
  const st = draft ? ZONE_STYLE[draft.type] ?? ZONE_STYLE.PRECAUTIONARY : null;

  return (
    <div className="flex h-full">
      <div className={clsx('relative flex-1', drawing && 'cursor-crosshair')}>
        <MapContainer center={center} zoom={me?.centre.zoom ?? 12} className="h-full w-full">
          <TileLayer url="https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png" attribution="&copy; OpenStreetMap contributors &copy; CARTO" />
          <ClickToAdd enabled={drawing} onAdd={(p) => draft && setPoly([...draft.polygon, p])} />
          {others.map((z) => {
            const s = ZONE_STYLE[z.type] ?? ZONE_STYLE.PRECAUTIONARY;
            return (
              <Polygon key={z.id} positions={z.polygon} eventHandlers={{ click: (e) => { if (!drawing) { L.DomEvent.stopPropagation(e); pick(z); } } }}
                pathOptions={{ color: s.color, fillColor: s.fill, fillOpacity: z.active ? Math.max(s.fillOpacity, 0.04) : 0.01, weight: s.weight ?? 1, dashArray: z.active ? s.dash : '2 6', opacity: z.active ? 1 : 0.4 }}>
                <Tooltip sticky>{z.name}{!z.active && ' (inactive)'}{editable && !drawing ? ' — click to edit' : ''}</Tooltip>
              </Polygon>
            );
          })}
          {draft && st && draft.polygon.length >= 2 && (draft.polygon.length >= 3 && !drawing
            ? <Polygon positions={draft.polygon} pathOptions={{ color: '#38bdf8', fillColor: st.fill, fillOpacity: 0.18, weight: 2 }} />
            : <Polyline positions={draft.polygon} pathOptions={{ color: '#38bdf8', weight: 2, dashArray: '4 4' }} />)}
          {draft?.polygon.map((p, i) => (
            <Marker key={`v${i}-${p[0]}-${p[1]}`} position={p} icon={vertexIcon} draggable eventHandlers={{
              dragend: (e) => { const ll = (e.target as L.Marker).getLatLng(); setPoly(draft.polygon.map((q, j) => (j === i ? [+ll.lat.toFixed(5), +ll.lng.toFixed(5)] : q))); },
              contextmenu: () => { if (draft.polygon.length > 3 || drawing) setPoly(draft.polygon.filter((_, j) => j !== i)); },
            }} />
          ))}
          {mids.map((m) => (
            <Fragment key={`m${m.i}`}>
              <Marker position={m.pos} icon={midIcon} draggable eventHandlers={{
                dragend: (e) => { const ll = (e.target as L.Marker).getLatLng(); const p = [...draft!.polygon]; p.splice(m.i + 1, 0, [+ll.lat.toFixed(5), +ll.lng.toFixed(5)]); setPoly(p); },
              }} />
            </Fragment>
          ))}
        </MapContainer>
        {drawing && <div className="absolute left-1/2 top-3 z-[500] -translate-x-1/2 rounded bg-ink-900/95 px-3 py-1.5 text-xs text-slate-200">Click on the map to add corners ({draft?.polygon.length ?? 0}) · right-click a corner to remove it · <button className="text-cyan-300" onClick={() => setDrawing(false)} disabled={(draft?.polygon.length ?? 0) < 3}>Finish shape</button></div>}
      </div>
      <aside className="w-[360px] space-y-3 overflow-y-auto border-l border-ink-700 bg-ink-900 p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Zones</h2>
          {editable && !draft && <Btn variant="primary" onClick={startNew}><Plus size={12} />New zone</Btn>}
        </div>
        {!editable && <p className="text-xs text-slate-500">Read-only: editing zones needs the supervisor (harbour master) role.</p>}
        {draft ? (
          <div className="space-y-3 rounded border border-ink-700 p-3">
            <div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{draft.id ? 'Edit zone' : 'New zone'}</span><button onClick={() => { setDraft(null); setDrawing(false); }} className="text-slate-500 hover:text-slate-200"><X size={14} /></button></div>
            <Field label="Name"><input className={inputCls} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
            <Field label="Type"><select className={inputCls} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>{ZONE_TYPES.map((t) => <option key={t} value={t}>{human(t)}</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Speed limit (kn)"><input type="number" className={inputCls} value={draft.maxSpeed ?? ''} onChange={(e) => setDraft({ ...draft, maxSpeed: e.target.value ? Number(e.target.value) : null })} /></Field>
              <Field label="Charted depth (m)"><input type="number" className={inputCls} value={draft.minDepth ?? ''} onChange={(e) => setDraft({ ...draft, minDepth: e.target.value ? Number(e.target.value) : null })} /></Field>
            </div>
            {draft.type === 'BERTH' && <Field label="PCS berth code"><input className={inputCls} value={draft.pcsBerthCode ?? ''} onChange={(e) => setDraft({ ...draft, pcsBerthCode: e.target.value })} /></Field>}
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />Active (used by the alert rules)</label>
            <div className="text-[11px] text-slate-500">{draft.polygon.length} corners · drag a corner to move it, drag a round handle to add a corner, right-click a corner to remove it · Ctrl+Z undoes</div>
            <div className="flex flex-wrap gap-1.5">
              <Btn variant="primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}><Save size={12} />Save</Btn>
              {!drawing && <Btn onClick={() => setDrawing(true)}><Plus size={12} />Add corners</Btn>}
              <Btn variant="ghost" disabled={!history.length} onClick={() => { setDraft({ ...draft, polygon: history[history.length - 1] }); setHistory(history.slice(0, -1)); }}><Undo2 size={12} />Undo</Btn>
              {draft.id && <Btn variant="danger" onClick={() => { if (confirm(`Delete zone "${draft.name}"? Alerts that depend on it stop.`)) remove.mutate(); }}><Trash2 size={12} />Delete</Btn>}
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            {(zones.data ?? []).map((z) => (
              <button key={z.id} onClick={() => pick(z)} disabled={!editable} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-ink-800">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: (ZONE_STYLE[z.type] ?? ZONE_STYLE.PRECAUTIONARY).color }} />
                <span className={clsx('flex-1', !z.active && 'text-slate-500 line-through')}>{z.name}</span>
                <Pill>{human(z.type)}</Pill>
              </button>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
