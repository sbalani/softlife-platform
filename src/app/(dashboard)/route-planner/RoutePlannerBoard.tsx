"use client";

import { useActionState, useState } from "react";
import { saveRouteScheduleDay, type RoutePlannerResult } from "./actions";

type Operator = { id: string; name: string };
type Machine = { id: string; name: string };
type RouteDraft = { operatorId: string; startTime: string; spacingMinutes: number; machineIds: string[] };

function visitTime(startTime: string, offsetMinutes: number) {
  const [hour, minute] = startTime.split(":").map(Number);
  const total = hour * 60 + minute + offsetMinutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function RoutePlannerBoard({ serviceDate, operators, machines, initialRoutes }: { serviceDate: string; operators: Operator[]; machines: Machine[]; initialRoutes: RouteDraft[] }) {
  const [routes, setRoutes] = useState<RouteDraft[]>(() => operators.map((operator) => initialRoutes.find((route) => route.operatorId === operator.id) ?? { operatorId: operator.id, startTime: "10:00", spacingMinutes: 120, machineIds: [] }));
  const [draggedMachineId, setDraggedMachineId] = useState<string | null>(null);
  const [result, action, pending] = useActionState<RoutePlannerResult | null, FormData>(saveRouteScheduleDay, null);
  const assigned = new Set(routes.flatMap((route) => route.machineIds));
  const machineName = (id: string) => machines.find((machine) => machine.id === id)?.name ?? "Unknown machine";
  const assign = (operatorId: string, machineId: string, at?: number) => setRoutes((current) => current.map((route) => {
    const without = route.machineIds.filter((id) => id !== machineId);
    if (route.operatorId !== operatorId) return { ...route, machineIds: without };
    const next = [...without]; next.splice(at ?? next.length, 0, machineId);
    const [hour, minute] = route.startTime.split(":").map(Number);
    const availableMinutes = 20 * 60 - hour * 60 - minute;
    const maxSpacing = next.length > 1 ? Math.floor(availableMinutes / (next.length - 1) / 15) * 15 : route.spacingMinutes;
    return { ...route, machineIds: next, spacingMinutes: maxSpacing >= 15 && route.spacingMinutes > maxSpacing ? maxSpacing : route.spacingMinutes };
  }));
  const remove = (machineId: string) => setRoutes((current) => current.map((route) => ({ ...route, machineIds: route.machineIds.filter((id) => id !== machineId) })));
  const move = (operatorId: string, index: number, direction: -1 | 1) => setRoutes((current) => current.map((route) => {
    if (route.operatorId !== operatorId) return route;
    const target = index + direction;
    if (target < 0 || target >= route.machineIds.length) return route;
    const machineIds = [...route.machineIds];
    [machineIds[index], machineIds[target]] = [machineIds[target], machineIds[index]];
    return { ...route, machineIds };
  }));

  return <form action={action} className="space-y-5">
    <input type="hidden" name="service_date" value={serviceDate} />
    <input type="hidden" name="routes" value={JSON.stringify(routes.map((route) => ({ operator_id: route.operatorId, start_time: route.startTime, spacing_minutes: route.spacingMinutes, stops: route.machineIds.map((machineId) => ({ machine_id: machineId })) })))} />
    <section className="rounded-2xl border border-line bg-white p-4">
      <h2 className="font-display text-lg font-bold text-cocoa">Unassigned machines</h2>
      <p className="mb-3 text-xs text-taupe">Drag a machine into an operator route. Moving it between columns reassigns it.</p>
      <div className="flex min-h-16 flex-wrap gap-2 rounded-xl border border-dashed border-line bg-cream/30 p-3" onDragOver={(event) => event.preventDefault()} onDrop={() => { if (draggedMachineId) remove(draggedMachineId); }}>
        {machines.filter((machine) => !assigned.has(machine.id)).map((machine) => <button type="button" draggable key={machine.id} onDragStart={() => setDraggedMachineId(machine.id)} onDragEnd={() => setDraggedMachineId(null)} className="cursor-grab rounded-lg border border-line bg-white px-3 py-2 text-sm font-bold text-cocoa shadow-sm active:cursor-grabbing">{machine.name}</button>)}
        {machines.every((machine) => assigned.has(machine.id)) && <span className="text-sm text-taupe">Every deployed machine is assigned.</span>}
      </div>
    </section>
    <div className="grid gap-4 xl:grid-cols-2">
      {routes.map((route) => {
        const operator = operators.find((item) => item.id === route.operatorId)!;
        return <section key={route.operatorId} className="rounded-2xl border border-line bg-white p-4" onDragOver={(event) => event.preventDefault()} onDrop={() => { if (draggedMachineId) assign(route.operatorId, draggedMachineId); }}>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-display text-lg font-bold text-cocoa">{operator.name}</h2><p className="text-xs text-taupe">{route.machineIds.length} planned visit{route.machineIds.length === 1 ? "" : "s"}</p></div><div className="flex gap-2"><label className="text-xs font-bold text-taupe">Start<input type="time" value={route.startTime} onChange={(event) => setRoutes((current) => current.map((item) => item.operatorId === route.operatorId ? { ...item, startTime: event.target.value } : item))} className="mt-1 block rounded-lg border border-line px-2 py-1 text-sm text-cocoa" /></label><label className="text-xs font-bold text-taupe">Gap<input type="number" min="15" max="240" step="15" value={route.spacingMinutes} onChange={(event) => setRoutes((current) => current.map((item) => item.operatorId === route.operatorId ? { ...item, spacingMinutes: Number(event.target.value) } : item))} className="mt-1 block w-20 rounded-lg border border-line px-2 py-1 text-sm text-cocoa" /></label></div></div>
          <div className="min-h-24 space-y-2 rounded-xl border border-dashed border-line bg-sand/20 p-2">
            {route.machineIds.map((machineId, index) => <div key={machineId} draggable onDragStart={() => setDraggedMachineId(machineId)} onDragEnd={() => setDraggedMachineId(null)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.stopPropagation(); if (draggedMachineId) assign(route.operatorId, draggedMachineId, index); }} className="flex cursor-grab items-center gap-3 rounded-lg border border-line bg-white p-3 shadow-sm"><span className="flex h-8 w-12 items-center justify-center rounded-md bg-terracotta/10 text-xs font-bold text-terracotta">{visitTime(route.startTime, index * route.spacingMinutes)}</span><span className="min-w-0 flex-1 truncate text-sm font-bold text-cocoa">{machineName(machineId)}</span><button type="button" title="Move earlier" disabled={index === 0} onClick={() => move(route.operatorId, index, -1)} className="rounded px-1 text-sm font-bold text-taupe disabled:opacity-30">&uarr;</button><button type="button" title="Move later" disabled={index === route.machineIds.length - 1} onClick={() => move(route.operatorId, index, 1)} className="rounded px-1 text-sm font-bold text-taupe disabled:opacity-30">&darr;</button><button type="button" onClick={() => remove(machineId)} className="text-xs font-bold text-danger">Remove</button></div>)}
            {!route.machineIds.length && <p className="px-2 py-6 text-center text-sm text-taupe">Drop machines here</p>}
          </div>
        </section>;
      })}
    </div>
    <div className="flex items-center gap-3"><button type="submit" disabled={pending} className="rounded-lg bg-terracotta px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60">{pending ? "Publishing..." : "Publish day routes"}</button>{result?.ok && <span className="text-sm font-bold text-sage">Routes published.</span>}{result && !result.ok && <span className="text-sm font-bold text-danger">{result.error}</span>}</div>
  </form>;
}
