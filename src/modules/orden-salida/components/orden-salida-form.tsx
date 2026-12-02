"use client";

import React, { startTransition, useActionState, useEffect, useMemo, useRef, useState } from "react";
import type { Bodega, Centro, Unidad } from "@prisma/client";
import { toast } from "sonner";

// actions
import { listarLotesDisponibles } from "@/modules/orden-salida/actions/lotes-disponibles.action";
import { crearOrdenSalida } from "@/modules/orden-salida/actions/orden-salida.action";

// components
import { BotonDescargarComprobante } from "@/modules/orden-salida/components/boton-descargar-comprobante";
import { OrdenSalidaDetallesField } from "@/modules/orden-salida/components/orden-salida-detalles-field";
import { ActionMessage } from "@/shared/components/ui/action-message";
import { Button } from "@/shared/components/ui/button";
import { FormSubmit } from "@/shared/components/ui/form-submit";
import { Input } from "@/shared/components/ui/input";
import { Select } from "@/shared/components/ui/select";

// constants
import { TIPOS_SALIDA, clasificarUnidadesSalida } from "@/modules/orden-salida/constants/destinos";

// types
import { initialActionState } from "@/shared/types/action-state";

// utils
import { esProductoCompatibleConBodega } from "@/shared/utils/compatibilidad-bodega-producto";
import { obtenerFechaCalendarioChile, restarDiasFechaCalendario } from "@/shared/utils/fechas";

// types
import type { StockDisponible } from "@/modules/orden-salida/types/stock-disponible";

export function OrdenSalidaForm({
    centros,
    todosCentros = [],
    bodegas,
    bodegasDestino = [],
    unidades = [],
    stocks,
    centroId = null,
    bodegaId: bodegaIdProp = null,
    errorLotes,
    puedeFiltrarCentro = false
}: {
    centros: Centro[];
    todosCentros?: Centro[];
    bodegas: Bodega[];
    bodegasDestino?: Bodega[];
    unidades?: Unidad[];
    stocks: StockDisponible[];
    centroId?: string | null;
    bodegaId?: string | null;
    errorLotes?: string;
    puedeFiltrarCentro?: boolean;
}): React.ReactElement {
    const [state, formAction, pendiente] = useActionState(crearOrdenSalida, initialActionState);
    const formRef = useRef<HTMLFormElement>(null);
    const ultimoExitoProcesadoRef = useRef<string | null>(null);
    const fechaMaxima = obtenerFechaCalendarioChile();
    const fechaMinima = restarDiasFechaCalendario(fechaMaxima, 7);
    const centroInicial = centroId ?? centros[0]?.id ?? "";
    const bodegasIniciales = bodegas.filter((bodega) => bodega.centroId === centroInicial);
    const bodegaInicial = bodegaIdProp
        ? (bodegasIniciales.some((bodega) => bodega.id === bodegaIdProp) ? bodegaIdProp : "")
        : (bodegasIniciales[0]?.id ?? "");
    const [fecha, setFecha] = useState(fechaMaxima);
    const [centroSeleccionado, setCentroSeleccionado] = useState(centroInicial);
    const bodegasFiltradas = bodegas.filter((bodega) => bodega.centroId === centroSeleccionado);
    const [bodegaId, setBodegaId] = useState(bodegaInicial);
    const [lotes, setLotes] = useState<StockDisponible[]>(stocks);
    const [cargandoLotes, setCargandoLotes] = useState(false);
    const [recargas, setRecargas] = useState(0);
    const [resetKey, setResetKey] = useState(0);
    const [lineasSeleccionadas, setLineasSeleccionadas] = useState<string[]>([]);
    const { consumo: opcionesConsumo, merma: opcionesMerma } = useMemo(
        () => clasificarUnidadesSalida(unidades),
        [unidades]
    );
    const [destinoConsumoMerma, setDestinoConsumoMerma] = useState(opcionesConsumo[0] ?? "");
    const [correoDestino, setCorreoDestino] = useState("");
    const [advertenciaCaducidadAceptada, setAdvertenciaCaducidadAceptada] = useState(false);

    useEffect(() => {
        if (errorLotes) {
            toast.error(errorLotes);
        }
    }, [errorLotes]);

    useEffect(() => {
        if (!bodegaId) {
            setCargandoLotes(false);
            setLotes([]);
            return;
        }
        if (recargas === 0 && bodegaId === bodegaIdProp) {
            setCargandoLotes(false);
            setLotes(stocks);
            return;
        }

        let vigente = true;
        setCargandoLotes(true);
        listarLotesDisponibles(bodegaId)
            .then((resultado) => {
                if (!vigente) {
                    return;
                }
                if (!resultado.ok) {
                    toast.error(resultado.message);
                }
                setLotes(resultado.lotes);
            })
            .catch(() => {
                if (vigente) {
                    toast.error("No fue posible cargar los lotes de la bodega.");
                    setLotes([]);
                }
            })
            .finally(() => {
                if (vigente) {
                    setCargandoLotes(false);
                }
            });

        return () => {
            vigente = false;
        };
    }, [bodegaId, bodegaIdProp, recargas, stocks]);
    const [tipoSalida, setTipoSalida] = useState("Consumo Interno");
    const esMerma = tipoSalida.trim().toLowerCase() === "merma";
    const esTraspasoBodega = tipoSalida.trim().toLowerCase() === "a otra bodega";
    const esOtrosCentros = tipoSalida.trim().toLowerCase() === "a otros centros";
    const hayLineasSeleccionadas = lineasSeleccionadas.length > 0;

    const bodegasDestinoDisponibles = useMemo(() => {
        const pool = bodegasDestino && bodegasDestino.length > 0 ? bodegasDestino : bodegas;
        return pool.filter(
            (b) =>
                hayLineasSeleccionadas &&
                b.centroId === centroSeleccionado &&
                b.id !== bodegaId &&
                b.estado &&
                lineasSeleccionadas.every((linea) => esProductoCompatibleConBodega(b.tipo, linea))
        );
    }, [bodegasDestino, bodegas, centroSeleccionado, bodegaId, hayLineasSeleccionadas, lineasSeleccionadas]);
    const [bodegaDestinoId, setBodegaDestinoId] = useState("");

    const poolCentros = todosCentros && todosCentros.length > 0 ? todosCentros : centros;
    const otrosCentrosDisponibles = useMemo(
        () => poolCentros.filter((c) => c.id !== centroSeleccionado && c.estado !== false),
        [poolCentros, centroSeleccionado]
    );
    const [centroDestinoId, setCentroDestinoId] = useState(otrosCentrosDisponibles[0]?.id ?? "");

    const bodegasOtrosCentrosDisponibles = useMemo(() => {
        return bodegasDestino.filter(
            (b) =>
                b.centroId === centroDestinoId &&
                b.estado
        );
    }, [bodegasDestino, centroDestinoId]);
    // Sin preseleccion: el usuario debe elegir explicitamente la bodega que recibe el prestamo.
    const [bodegaDestinoOtroCentroId, setBodegaDestinoOtroCentroId] = useState("");
    const bodegaDestinoOtroCentro = useMemo(
        () => bodegasOtrosCentrosDisponibles.find((bodega) => bodega.id === bodegaDestinoOtroCentroId),
        [bodegasOtrosCentrosDisponibles, bodegaDestinoOtroCentroId]
    );
    const detalleIntercentrosHabilitado = fecha.length > 0
        && tipoSalida.length > 0
        && centroSeleccionado.length > 0
        && bodegaId.length > 0
        && centroDestinoId.length > 0
        && bodegaDestinoOtroCentroId.length > 0
        && Boolean(bodegaDestinoOtroCentro);

    useEffect(() => {
        const identificadorExito = state.id ?? state.ordenId;
        if (!state.ok || !identificadorExito || ultimoExitoProcesadoRef.current === identificadorExito) {
            return;
        }

        ultimoExitoProcesadoRef.current = identificadorExito;
        formRef.current?.reset();
        setFecha(fechaMaxima);
        setCentroSeleccionado(centroInicial);
        setBodegaId(bodegaInicial);
        setTipoSalida("Consumo Interno");
        setBodegaDestinoId("");
        setCentroDestinoId(otrosCentrosDisponibles[0]?.id ?? "");
        setBodegaDestinoOtroCentroId("");
        setDestinoConsumoMerma(opcionesConsumo[0] ?? "");
        setCorreoDestino("");
        setAdvertenciaCaducidadAceptada(false);
        setLineasSeleccionadas([]);
        setResetKey((actual) => actual + 1);
        setRecargas((actual) => actual + 1);
    }, [state, fechaMaxima, centroInicial, bodegaInicial, otrosCentrosDisponibles, opcionesConsumo]);

    useEffect(() => {
        if (bodegaDestinoId && !bodegasDestinoDisponibles.some((b) => b.id === bodegaDestinoId)) {
            setBodegaDestinoId("");
        }
    }, [bodegasDestinoDisponibles, bodegaDestinoId]);

    useEffect(() => {
        if (bodegaDestinoOtroCentroId && !bodegasOtrosCentrosDisponibles.some((b) => b.id === bodegaDestinoOtroCentroId)) {
            setBodegaDestinoOtroCentroId("");
        }
    }, [bodegasOtrosCentrosDisponibles, bodegaDestinoOtroCentroId]);

    useEffect(() => {
        if (!otrosCentrosDisponibles.some((c) => c.id === centroDestinoId)) {
            setCentroDestinoId(otrosCentrosDisponibles[0]?.id ?? "");
            setBodegaDestinoOtroCentroId("");
        }
    }, [otrosCentrosDisponibles, centroDestinoId]);

    function cambiarCentro(nuevoCentroId: string): void {
        setCentroSeleccionado(nuevoCentroId);
        const disponibles = bodegas.filter((b) => b.centroId === nuevoCentroId);
        setBodegaId(disponibles[0]?.id ?? "");
        setResetKey((actual) => actual + 1);
    }

    function cambiarBodegaOrigen(nuevaBodegaId: string): void {
        setBodegaId(nuevaBodegaId);
        setResetKey((actual) => actual + 1);
    }

    function cambiarTipoSalida(nuevoTipoSalida: string): void {
        if (esOtrosCentros && nuevoTipoSalida.trim().toLowerCase() !== "a otros centros") {
            setBodegaDestinoOtroCentroId("");
            setLineasSeleccionadas([]);
            setResetKey((actual) => actual + 1);
        }
        setDestinoConsumoMerma(
            nuevoTipoSalida.trim().toLowerCase() === "merma"
                ? (opcionesMerma[0] ?? "")
                : (opcionesConsumo[0] ?? "")
        );
        setAdvertenciaCaducidadAceptada(false);
        setTipoSalida(nuevoTipoSalida);
    }

    function cambiarBodegaDestinoOtroCentro(nuevaBodegaId: string): void {
        setBodegaDestinoOtroCentroId(nuevaBodegaId);
        setResetKey((actual) => actual + 1);
    }

    function enviarFormulario(event: React.FormEvent<HTMLFormElement>): void {
        event.preventDefault();
        const datos = new FormData(event.currentTarget);
        startTransition(() => {
            formAction(datos);
        });
    }

    return (
        <form ref={formRef} onSubmit={enviarFormulario} className="grid gap-3 md:grid-cols-3">
            {state.ok && state.codigoRecepcion && (
                <div className="md:col-span-3 rounded-lg border border-teal-200 bg-teal-50 p-4 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-600 text-white font-bold">
                            ✔
                        </div>
                        <div>
                            <p className="text-xs uppercase tracking-wider font-semibold text-teal-800">
                                Código de Recepción Generado (Traspaso en Tránsito)
                            </p>
                            <p className="text-xl font-mono font-bold text-teal-950 tracking-wider">
                                {state.codigoRecepcion}
                            </p>
                            <p className="text-xs text-teal-700">
                                Comparta este código de 7 caracteres con el centro receptor para su ingreso físico.
                            </p>
                        </div>
                    </div>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="border-teal-300 bg-white hover:bg-teal-100 text-teal-900 shrink-0"
                        onClick={() => {
                            if (state.codigoRecepcion) {
                                navigator.clipboard.writeText(state.codigoRecepcion);
                                toast.success("Código copiado al portapapeles");
                            }
                        }}
                    >
                        Copiar Código
                    </Button>
                </div>
            )}
            <label className="space-y-1 text-sm">
                <span>Fecha</span>
                <Input
                    type="date"
                    name="fecha"
                    min={fechaMinima}
                    max={fechaMaxima}
                    value={fecha}
                    onChange={(event) => setFecha(event.currentTarget.value)}
                    required
                />
            </label>
            <label className="space-y-1 text-sm">
                <span>Centro</span>
                {puedeFiltrarCentro ? (
                    <Select
                        name="centroId"
                        value={centroSeleccionado}
                        onChange={(event) => cambiarCentro(event.currentTarget.value)}
                        required
                    >
                        {centros.map((centro) => (
                            <option key={centro.id} value={centro.id}>
                                {centro.nombre}
                            </option>
                        ))}
                    </Select>
                ) : (
                    <>
                        <input type="hidden" name="centroId" value={centroSeleccionado} readOnly />
                        <div className="flex h-10 items-center rounded-md border bg-muted/30 px-3 text-sm text-muted-foreground">
                            {centros.find((centro) => centro.id === centroSeleccionado)?.nombre ?? "Centro asignado"}
                        </div>
                    </>
                )}
            </label>
            <label className="space-y-1 text-sm">
                <span>Bodega</span>
                <Select
                    name="bodegaId"
                    required
                    value={bodegaId}
                    onChange={(event) => cambiarBodegaOrigen(event.currentTarget.value)}
                >
                    {!bodegaId && bodegasFiltradas.length > 0 && <option value="">Seleccione una bodega</option>}
                    {bodegasFiltradas.length === 0 && <option value="">Sin bodegas disponibles</option>}
                    {bodegasFiltradas.map((bodega) => (
                        <option key={bodega.id} value={bodega.id}>
                            {bodega.nombre}
                        </option>
                    ))}
                </Select>
            </label>
            <label className="space-y-1 text-sm">
                <span>Tipo salida</span>
                <Select
                    name="tipoSalida"
                    required
                    value={tipoSalida}
                    onChange={(event) => cambiarTipoSalida(event.currentTarget.value)}
                >
                    {TIPOS_SALIDA.map((tipo) => (
                        <option key={tipo} value={tipo}>
                            {tipo}
                        </option>
                    ))}
                </Select>
            </label>
            {esTraspasoBodega ? (
                <label className="space-y-1 text-sm">
                    <span>Bodega destino (Mismo centro) *</span>
                    <Select
                        name="bodegaDestinoId"
                        required
                        value={bodegaDestinoId}
                        onChange={(event) => setBodegaDestinoId(event.currentTarget.value)}
                    >
                        <option value="">
                            {bodegasDestinoDisponibles.length === 0
                                ? hayLineasSeleccionadas
                                    ? "No hay destinos compatibles con los productos seleccionados"
                                    : "Seleccione productos primero"
                                : "Seleccione la bodega destino"}
                        </option>
                        {bodegasDestinoDisponibles.map((bodega) => (
                            <option key={bodega.id} value={bodega.id}>
                                {bodega.nombre}
                            </option>
                        ))}
                    </Select>
                    <input
                        type="hidden"
                        name="destino"
                        value={bodegasDestinoDisponibles.find((b) => b.id === bodegaDestinoId)?.nombre ?? ""}
                    />
                </label>
            ) : esOtrosCentros ? (
                <>
                    <label className="space-y-1 text-sm">
                        <span>Centro de salud destino *</span>
                        <Select
                            key="a-otros-centros"
                            name="centroDestinoId"
                            required
                            value={centroDestinoId}
                            onChange={(event) => {
                                setCentroDestinoId(event.currentTarget.value);
                                setBodegaDestinoOtroCentroId("");
                            }}
                        >
                            {otrosCentrosDisponibles.length === 0 && (
                                <option value="">No hay otros centros disponibles</option>
                            )}
                            {otrosCentrosDisponibles.map((centro) => (
                                <option key={centro.id} value={centro.id}>
                                    {centro.nombre}
                                </option>
                            ))}
                        </Select>
                        <input
                            type="hidden"
                            name="destino"
                            value={otrosCentrosDisponibles.find((c) => c.id === centroDestinoId)?.nombre ?? ""}
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span>Bodega destino (Centro receptor) *</span>
                        <Select
                            key="bodega-destino-otro-centro"
                            name="bodegaDestinoId"
                            required
                            value={bodegaDestinoOtroCentroId}
                            onChange={(event) => cambiarBodegaDestinoOtroCentro(event.currentTarget.value)}
                        >
                            <option value="">
                                {bodegasOtrosCentrosDisponibles.length === 0
                                    ? "No hay bodegas disponibles para el centro seleccionado"
                                    : "Seleccione la bodega destino"}
                            </option>
                            {bodegasOtrosCentrosDisponibles.map((bodega) => (
                                <option key={bodega.id} value={bodega.id}>
                                    {bodega.nombre}
                                </option>
                            ))}
                        </Select>
                    </label>
                </>
            ) : esMerma ? (
                <label className="space-y-1 text-sm">
                    <span>Causal / Justificación sanitaria *</span>
                    <Select
                        key="merma"
                        name="destino"
                        required
                        value={destinoConsumoMerma}
                        onChange={(event) => setDestinoConsumoMerma(event.currentTarget.value)}
                    >
                        {opcionesMerma.length === 0 && (
                            <option value="">No hay causales de merma en Mantenedores &gt; Unidades</option>
                        )}
                        {opcionesMerma.map((causal) => (
                            <option key={causal} value={causal}>
                                {causal}
                            </option>
                        ))}
                    </Select>
                </label>
            ) : (
                <label className="space-y-1 text-sm">
                    <span>Servicio / Unidad clínica destino *</span>
                    <Select
                        key="consumo-interno"
                        name="destino"
                        required
                        value={destinoConsumoMerma}
                        onChange={(event) => setDestinoConsumoMerma(event.currentTarget.value)}
                    >
                        {opcionesConsumo.length === 0 && (
                            <option value="">No hay unidades clínicas en Mantenedores &gt; Unidades</option>
                        )}
                        {opcionesConsumo.map((unidad) => (
                            <option key={unidad} value={unidad}>
                                {unidad}
                            </option>
                        ))}
                    </Select>
                </label>
            )}
            <label className="space-y-1 text-sm">
                <span>Correo destino</span>
                <Input
                    type="email"
                    name="correoDestino"
                    placeholder="Opcional"
                    value={correoDestino}
                    onChange={(event) => setCorreoDestino(event.currentTarget.value)}
                />
            </label>

            {esOtrosCentros && (
                <div className="md:col-span-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 flex items-start gap-2.5">
                    <input
                        type="checkbox"
                        id="advertenciaCaducidadAceptada"
                        name="advertenciaCaducidadAceptada"
                        value="true"
                        checked={advertenciaCaducidadAceptada}
                        onChange={(event) => setAdvertenciaCaducidadAceptada(event.currentTarget.checked)}
                        className="mt-0.5 rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                    />
                    <label htmlFor="advertenciaCaducidadAceptada" className="cursor-pointer select-none">
                        <span className="font-semibold text-amber-950">Advertencia sanitaria (Insumos con vencimiento próximo): </span>
                        Confirmo que si alguno de los insumos seleccionados vence dentro del plazo de 1 semana, el centro de salud de destino está debidamente notificado y se destinará a uso urgente e inmediato antes de su fecha de caducidad.
                    </label>
                </div>
            )}
            <div className="border-t pt-3 md:col-span-3">
                <p className="mb-3 text-sm font-medium">Detalle</p>
                {cargandoLotes ? (
                    <p className="text-sm text-muted-foreground">Cargando lotes de la bodega…</p>
                ) : null}
                {esOtrosCentros && !detalleIntercentrosHabilitado ? (
                    <div className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
                        Complete fecha, tipo de salida, centro de destino y bodega de destino para agregar productos.
                    </div>
                ) : (
                    <OrdenSalidaDetallesField
                        key={resetKey}
                        bodegaId={bodegaId}
                        stocks={lotes}
                        tipoSalida={tipoSalida}
                        tipoBodegaDestino={esOtrosCentros ? bodegaDestinoOtroCentro?.tipo : undefined}
                        onLineasSeleccionadasChange={setLineasSeleccionadas}
                    />
                )}
            </div>
            {state.ok && state.id && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 md:col-span-3">
                    <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm">✓ Salida registrada con éxito</span>
                        <span className="text-muted-foreground">· N°: {state.id}</span>
                    </div>
                    <BotonDescargarComprobante
                        ordenId={state.id}
                        label="Descargar Comprobante PDF"
                        variant="default"
                        size="sm"
                        className="bg-emerald-700 hover:bg-emerald-800 text-white"
                    />
                </div>
            )}
            {state.ok && state.advertencia && (
                <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 md:col-span-3" role="alert">
                    {state.advertencia}
                </p>
            )}
            <div className="flex items-center gap-3 md:col-span-3">
                <FormSubmit label="Registrar salida" pending={pendiente} />
                <ActionMessage state={state} enlaceExito={{ href: "/salidas/registros", etiqueta: "Ver registros de salida" }} />
            </div>
        </form>
    );
}
