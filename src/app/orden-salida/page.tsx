import { redirect } from "next/navigation";

// lib
import { puedeOperarSalida } from "@/shared/lib/auth";
import { requireRouteSessionUser } from "@/shared/lib/ruta-protegida";

export const dynamic = "force-dynamic";

export default async function OrdenSalidaPage(): Promise<never> {
    const usuario = await requireRouteSessionUser();

    redirect(puedeOperarSalida(usuario.rol) ? "/salidas/nueva" : "/salidas/registros");
}
