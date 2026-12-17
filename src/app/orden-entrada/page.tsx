import { redirect } from "next/navigation";

// lib
import { puedeOperarEntrada } from "@/shared/lib/auth";
import { requireRouteSessionUser } from "@/shared/lib/ruta-protegida";

export const dynamic = "force-dynamic";

export default async function OrdenEntradaPage(): Promise<never> {
    const usuario = await requireRouteSessionUser();

    redirect(puedeOperarEntrada(usuario.rol) ? "/entradas/nueva" : "/entradas/registros");
}
