import type * as React from "react";

// actions
import { listarLotesDisponibles, type LotesDisponiblesResultado } from "@/modules/orden-salida/actions/lotes-disponibles.action";

// components
import { OrdenSalidaForm } from "@/modules/orden-salida/components/orden-salida-form";
import { SinPermisoRegistro } from "@/shared/components/inventario/sin-permiso-registro";
import { AppLayout } from "@/shared/components/layout/app-layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";

// lib
import { puedeOperarSalida } from "@/shared/lib/auth";
import { obtenerAlcanceInventario } from "@/shared/lib/inventario-alcance";
import { prisma } from "@/shared/lib/prisma";
import { requireRouteSessionUser } from "@/shared/lib/ruta-protegida";

export const dynamic = "force-dynamic";

const SIN_LOTES: LotesDisponiblesResultado = { ok: true, message: "", lotes: [] };

export default async function NuevaSalidaPage(): Promise<React.ReactElement> {
    await requireRouteSessionUser();
    const alcance = await obtenerAlcanceInventario();
    const puedeRegistrar = puedeOperarSalida(alcance.usuario.rol);
    const centroInicial = alcance.centroId ?? alcance.centros[0]?.id ?? null;
    const bodegaInicial = alcance.bodegaId ?? alcance.bodegas.find((bodega) => bodega.centroId === centroInicial)?.id ?? null;
    const [lotesIniciales, bodegasDestino, todosCentros, unidades] = puedeRegistrar
        ? await Promise.all([
              bodegaInicial ? listarLotesDisponibles(bodegaInicial) : Promise.resolve(SIN_LOTES),
              prisma.bodega.findMany({
                  where: { estado: true },
                  orderBy: { nombre: "asc" }
              }),
              prisma.centro.findMany({
                  where: { estado: true },
                  orderBy: { nombre: "asc" }
              }),
              prisma.unidad.findMany({
                  orderBy: { descripcion: "asc" }
              })
          ])
        : [SIN_LOTES, [], [], []];

    return (
        <AppLayout>
            <div className="space-y-6">
                <div>
                    <p className="text-sm text-muted-foreground">Despacho y consumo con validación de stock</p>
                    <h2 className="text-2xl font-semibold">Nueva salida</h2>
                </div>
                {puedeRegistrar ? (
                    <Card>
                        <CardHeader>
                            <CardTitle>Nueva salida</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <OrdenSalidaForm
                                centros={alcance.centros}
                                todosCentros={todosCentros}
                                bodegas={alcance.bodegas}
                                bodegasDestino={bodegasDestino}
                                unidades={unidades}
                                stocks={lotesIniciales.lotes}
                                errorLotes={lotesIniciales.ok ? undefined : lotesIniciales.message}
                                centroId={centroInicial}
                                bodegaId={bodegaInicial}
                                puedeFiltrarCentro={alcance.puedeFiltrarCentro}
                            />
                        </CardContent>
                    </Card>
                ) : (
                    <SinPermisoRegistro
                        mensaje="Tu rol no permite registrar salidas."
                        hrefRegistros="/salidas/registros"
                        etiquetaRegistros="Ver registros de salida"
                    />
                )}
            </div>
        </AppLayout>
    );
}
