"use client";

import * as React from "react";
import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Centro } from "@prisma/client";
import { toast } from "sonner";

// components
import type { BodegaConCentro } from "@/modules/mantenedores/components/bodegas/bodegas-tabla";
import { CentroDetalle } from "@/modules/mantenedores/components/centros/centro-detalle";
import { CentrosTabla } from "@/modules/mantenedores/components/centros/centros-tabla";

interface CentrosMantenedorProps {
    centros: Centro[];
    bodegas: BodegaConCentro[];
}

export function CentrosMantenedor({ centros, bodegas }: CentrosMantenedorProps): React.ReactElement {
    const router = useRouter();
    const searchParams = useSearchParams();
    const abiertoDesdeLista = React.useRef(false);
    const centroId = searchParams.get("centroId");
    const centro = centroId ? centros.find((item) => item.id === centroId) : undefined;
    const centroInvalido = Boolean(centroId && !centro);

    function navegarACentro(id: string): void {
        const params = new URLSearchParams(searchParams.toString());
        params.set("tab", "centros");
        params.set("centroId", id);
        abiertoDesdeLista.current = true;
        router.push(`/mantenedores?${params.toString()}`, { scroll: false });
    }

    function volver(): void {
        if (abiertoDesdeLista.current) {
            router.back();
            return;
        }
        router.replace("/mantenedores?tab=centros", { scroll: false });
    }

    function normalizarLista(): void {
        const params = new URLSearchParams(searchParams.toString());
        params.set("tab", "centros");
        params.delete("centroId");
        router.replace(`/mantenedores?${params.toString()}`, { scroll: false });
    }

    useEffect(() => {
        if (!centroInvalido) return;
        toast.error("El centro de salud seleccionado no fue encontrado.");
        normalizarLista();
        // El efecto depende del identificador inválido, no de la identidad del router.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [centroId, centroInvalido]);

    if (centro) {
        const bodegasCentro = bodegas.filter((bodega) => bodega.centroId === centro.id);
        return <CentroDetalle centro={centro} bodegas={bodegasCentro} onVolver={volver} />;
    }

    return <CentrosTabla centros={centros} bodegas={bodegas} onAdministrar={navegarACentro} />;
}
