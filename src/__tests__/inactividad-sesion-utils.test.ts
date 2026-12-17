import { describe, expect, it } from "vitest";

import {
    AVISO_INACTIVIDAD_SEGUNDOS,
    AVISO_URGENTE_SEGUNDOS,
    INACTIVIDAD_SESION_SEGUNDOS
} from "@/config/auth";
import {
    calcularEstadoInactividad,
    esEventoActividadSignificativa
} from "@/modules/auth/utils/inactividad";

describe("utilidades de inactividad de sesión", () => {
    it("calcula el menor vencimiento entre inactividad y máximo absoluto", () => {
        const ahoraMs = 1_000_000;
        const ultimaActividadMs = ahoraMs;
        const expiraPorInactividadMs =
            ultimaActividadMs + INACTIVIDAD_SESION_SEGUNDOS * 1_000;

        const estado = calcularEstadoInactividad({
            ahoraMs,
            ultimaActividadMs,
            expiracionAbsolutaMs: expiraPorInactividadMs + 10_000
        });

        expect(estado.venceEnMs).toBe(expiraPorInactividadMs);
        expect(estado.motivoVencimiento).toBe("inactividad");
        expect(estado.restanteSegundos).toBe(INACTIVIDAD_SESION_SEGUNDOS);

        const absoluto = calcularEstadoInactividad({
            ahoraMs,
            ultimaActividadMs,
            expiracionAbsolutaMs: expiraPorInactividadMs - 10_000
        });

        expect(absoluto.venceEnMs).toBe(expiraPorInactividadMs - 10_000);
        expect(absoluto.motivoVencimiento).toBe("duracion_maxima");
    });

    it("cambia a aviso con 5 minutos restantes y a urgente con 1 minuto", () => {
        const ahoraMs = 2_000_000;
        const expiracionAbsolutaMs = ahoraMs + 60 * 60 * 1_000;

        const aviso = calcularEstadoInactividad({
            ahoraMs,
            ultimaActividadMs:
                ahoraMs + (AVISO_INACTIVIDAD_SEGUNDOS - INACTIVIDAD_SESION_SEGUNDOS) * 1_000,
            expiracionAbsolutaMs
        });
        expect(aviso.fase).toBe("aviso");
        expect(aviso.restanteSegundos).toBe(AVISO_INACTIVIDAD_SEGUNDOS);

        const urgente = calcularEstadoInactividad({
            ahoraMs,
            ultimaActividadMs:
                ahoraMs + (AVISO_URGENTE_SEGUNDOS - INACTIVIDAD_SESION_SEGUNDOS) * 1_000,
            expiracionAbsolutaMs
        });
        expect(urgente.fase).toBe("urgente");
        expect(urgente.restanteSegundos).toBe(AVISO_URGENTE_SEGUNDOS);
    });

    it("marca la sesión vencida al alcanzar exactamente el límite", () => {
        const ahoraMs = 3_000_000;
        const estado = calcularEstadoInactividad({
            ahoraMs,
            ultimaActividadMs: ahoraMs - INACTIVIDAD_SESION_SEGUNDOS * 1_000,
            expiracionAbsolutaMs: ahoraMs + 60 * 60 * 1_000
        });

        expect(estado.fase).toBe("vencida");
        expect(estado.venceEnMs).toBe(ahoraMs);
        expect(estado.restanteSegundos).toBe(0);
    });

    it("elige duración máxima cuando ambos vencimientos ocurren en el mismo instante", () => {
        const ahoraMs = 4_000_000;

        const estado = calcularEstadoInactividad({
            ahoraMs,
            ultimaActividadMs: ahoraMs - INACTIVIDAD_SESION_SEGUNDOS * 1_000,
            expiracionAbsolutaMs: ahoraMs
        });

        expect(estado.motivoVencimiento).toBe("duracion_maxima");
    });

    it("reconoce click, keydown y navegación como actividad significativa", () => {
        expect(esEventoActividadSignificativa("click")).toBe(true);
        expect(esEventoActividadSignificativa("keydown")).toBe(true);
        expect(esEventoActividadSignificativa("navigation")).toBe(true);
    });

    it("ignora mousemove y scroll", () => {
        expect(esEventoActividadSignificativa("mousemove")).toBe(false);
        expect(esEventoActividadSignificativa("scroll")).toBe(false);
    });
});
