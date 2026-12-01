"use client";

import * as React from "react";
import { useMemo, useState, useTransition } from "react";
import type { Bodega, Centro } from "@prisma/client";
import { Edit2, Plus, Power, Search } from "lucide-react";
import { toast } from "sonner";

// actions
import { toggleEstadoBodega } from "@/modules/mantenedores/actions/mantenedores.action";

// components
import { BodegaFormModal } from "@/modules/mantenedores/components/bodegas/bodega-form-modal";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Select } from "@/shared/components/ui/select";
import { Table, Td, Th } from "@/shared/components/ui/table";

// types
import { initialActionState } from "@/shared/types/action-state";

export type BodegaConCentro = Bodega & { centro?: Centro | null };

interface BodegasTablaProps {
    bodegas: BodegaConCentro[];
    centro: Centro;
}

export function BodegasTabla({ bodegas, centro }: BodegasTablaProps): React.ReactElement {
    const [busqueda, setBusqueda] = useState("");
    const [filtroEstado, setFiltroEstado] = useState<"todos" | "activos" | "inactivos">("todos");
    const [modalAbierto, setModalAbierto] = useState(false);
    const [bodegaEditar, setBodegaEditar] = useState<BodegaConCentro | null>(null);
    const [isPending, startTransition] = useTransition();

    const bodegasFiltradas = useMemo(() => bodegas.filter((bodega) => {
        if (!bodega.nombre.toLowerCase().includes(busqueda.toLowerCase())) return false;
        if (filtroEstado === "activos") return bodega.estado;
        if (filtroEstado === "inactivos") return !bodega.estado;
        return true;
    }), [bodegas, busqueda, filtroEstado]);

    function abrirCrear(): void {
        setBodegaEditar(null);
        setModalAbierto(true);
    }

    function abrirEditar(bodega: BodegaConCentro): void {
        setBodegaEditar(bodega);
        setModalAbierto(true);
    }

    function handleToggleEstado(bodega: BodegaConCentro): void {
        const nuevoEstado = !bodega.estado;
        const confirmMsg = nuevoEstado
            ? `¿Deseas activar la bodega "${bodega.nombre}"?`
            : `¿Deseas desactivar la bodega "${bodega.nombre}"? Verifique que no mantenga existencias de stock disponibles.`;

        if (!window.confirm(confirmMsg)) return;

        const formData = new FormData();
        formData.append("id", bodega.id);
        formData.append("estado", String(nuevoEstado));
        startTransition(async () => {
            const res = await toggleEstadoBodega(initialActionState, formData);
            if (res.ok) toast.success(res.message);
            else toast.error(res.message);
        });
    }

    const mensajeVacio = bodegas.length === 0
        ? "Este centro aún no tiene bodegas."
        : "No se encontraron bodegas con los filtros aplicados.";

    return (
        <div className="space-y-4">
            {!centro.estado && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                    El centro está inactivo. Puedes consultar y editar sus bodegas, pero no crear ni activar bodegas.
                </div>
            )}

            <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                <div className="flex flex-1 flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                            placeholder="Buscar bodega por nombre…"
                            value={busqueda}
                            onChange={(e) => setBusqueda(e.target.value)}
                            className="pl-8"
                        />
                    </div>
                    <Select
                        value={filtroEstado}
                        onChange={(e) => setFiltroEstado(e.target.value as "todos" | "activos" | "inactivos")}
                        className="w-40"
                    >
                        <option value="todos">Todos los estados</option>
                        <option value="activos">Activas</option>
                        <option value="inactivos">Inactivas</option>
                    </Select>
                </div>
                <Button onClick={abrirCrear} disabled={!centro.estado} className="shrink-0 gap-1.5">
                    <Plus className="h-4 w-4" />
                    Nueva Bodega
                </Button>
            </div>

            <div className="overflow-x-auto rounded-md border bg-card">
                <Table>
                    <thead>
                        <tr>
                            <Th>Nombre</Th>
                            <Th className="w-28">Tipo</Th>
                            <Th className="w-32">Estado</Th>
                            <Th className="w-28 text-right">Acciones</Th>
                        </tr>
                    </thead>
                    <tbody>
                        {bodegasFiltradas.length === 0 ? (
                            <tr>
                                <Td colSpan={4} className="text-center py-8 text-muted-foreground">
                                    {mensajeVacio}
                                </Td>
                            </tr>
                        ) : bodegasFiltradas.map((bodega) => (
                            <tr key={bodega.id} className="hover:bg-muted/40 transition-colors">
                                <Td className="font-medium">{bodega.nombre}</Td>
                                <Td><Badge tone="default">{bodega.tipo === "ASEO" ? "Aseo" : "Clínica"}</Badge></Td>
                                <Td>
                                    <Badge tone={bodega.estado ? "success" : "muted"}>
                                        {bodega.estado ? "Activa" : "Inactiva"}
                                    </Badge>
                                </Td>
                                <Td className="text-right">
                                    <div className="flex items-center justify-end gap-1">
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-8 w-8 p-0"
                                            onClick={() => abrirEditar(bodega)}
                                            aria-label={`Editar ${bodega.nombre}`}
                                            title="Editar bodega"
                                        >
                                            <Edit2 className="h-4 w-4 text-muted-foreground" />
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-8 w-8 p-0"
                                            onClick={() => handleToggleEstado(bodega)}
                                            disabled={isPending || (!centro.estado && !bodega.estado)}
                                            aria-label={`${bodega.estado ? "Desactivar" : "Activar"} ${bodega.nombre}`}
                                            title={bodega.estado ? "Desactivar bodega" : "Activar bodega"}
                                        >
                                            <Power className={`h-4 w-4 ${bodega.estado ? "text-emerald-600" : "text-muted-foreground"}`} />
                                        </Button>
                                    </div>
                                </Td>
                            </tr>
                        ))}
                    </tbody>
                </Table>
            </div>

            <BodegaFormModal
                bodega={bodegaEditar}
                centro={centro}
                isOpen={modalAbierto}
                onClose={() => {
                    setModalAbierto(false);
                    setBodegaEditar(null);
                }}
            />
        </div>
    );
}
