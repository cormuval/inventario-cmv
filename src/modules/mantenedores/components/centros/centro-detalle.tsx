"use client";

import * as React from "react";
import { useState, useTransition } from "react";
import type { Centro } from "@prisma/client";
import { ArrowLeft, Edit2, Power, Warehouse } from "lucide-react";
import { toast } from "sonner";

// actions
import { toggleEstadoCentro } from "@/modules/mantenedores/actions/mantenedores.action";

// components
import { BodegasTabla, type BodegaConCentro } from "@/modules/mantenedores/components/bodegas/bodegas-tabla";
import { CentroFormModal } from "@/modules/mantenedores/components/centros/centro-form-modal";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";

// types
import { initialActionState } from "@/shared/types/action-state";

interface CentroDetalleProps {
    centro: Centro;
    bodegas: BodegaConCentro[];
    onVolver: () => void;
}

export function CentroDetalle({ centro, bodegas, onVolver }: CentroDetalleProps): React.ReactElement {
    const [modalAbierto, setModalAbierto] = useState(false);
    const [isPending, startTransition] = useTransition();

    function handleToggleEstado(): void {
        const nuevoEstado = !centro.estado;
        const mensaje = nuevoEstado
            ? `¿Deseas activar el centro "${centro.nombre}"?`
            : `¿Deseas desactivar el centro "${centro.nombre}"? Debes desactivar antes sus bodegas y usuarios activos.`;
        if (!window.confirm(mensaje)) return;

        const formData = new FormData();
        formData.append("id", centro.id);
        formData.append("estado", String(nuevoEstado));
        startTransition(async () => {
            const res = await toggleEstadoCentro(initialActionState, formData);
            if (res.ok) toast.success(res.message);
            else toast.error(res.message);
        });
    }

    return (
        <div className="space-y-6">
            <Button variant="ghost" onClick={onVolver} className="gap-2 px-0 hover:bg-transparent">
                <ArrowLeft className="h-4 w-4" />
                Volver a centros
            </Button>

            <div className="flex flex-col gap-4 rounded-lg border bg-muted/20 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-3">
                        <h3 className="text-xl font-semibold">{centro.nombre}</h3>
                        <Badge tone={centro.estado ? "success" : "muted"}>
                            {centro.estado ? "Activo" : "Inactivo"}
                        </Badge>
                    </div>
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Warehouse className="h-4 w-4" />
                        {bodegas.length} {bodegas.length === 1 ? "bodega registrada" : "bodegas registradas"}
                    </p>
                </div>
                <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setModalAbierto(true)} className="gap-2">
                        <Edit2 className="h-4 w-4" />
                        Editar centro
                    </Button>
                    <Button variant="outline" onClick={handleToggleEstado} disabled={isPending} className="gap-2">
                        <Power className="h-4 w-4" />
                        {centro.estado ? "Desactivar" : "Activar"}
                    </Button>
                </div>
            </div>

            <section className="space-y-3" aria-labelledby="bodegas-centro-title">
                <div>
                    <h4 id="bodegas-centro-title" className="text-lg font-semibold">Bodegas del centro</h4>
                    <p className="text-sm text-muted-foreground">
                        Crea y administra las dependencias de almacenamiento de este centro.
                    </p>
                </div>
                <BodegasTabla bodegas={bodegas} centro={centro} />
            </section>

            <CentroFormModal
                centro={centro}
                isOpen={modalAbierto}
                onClose={() => setModalAbierto(false)}
            />
        </div>
    );
}
