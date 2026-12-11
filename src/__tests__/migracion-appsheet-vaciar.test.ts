import { describe, expect, it } from "vitest";

// migracion
import { motivoParaNoVaciar, type ConteosPropiosDestino } from "../../prisma/scripts/migracion-appsheet/migrar";

const VACIO: ConteosPropiosDestino = {
    pedido: 0,
    pedidoDetalle: 0,
    pedidoPlantillaAseo: 0,
    log: 0
};

describe("motivoParaNoVaciar", () => {
    it("permite vaciar cuando no existen datos propios en el destino", () => {
        expect(motivoParaNoVaciar(VACIO, false)).toBeNull();
    });

    it("aborta con los conteos cuando hay filas en tablas propias y no se pasó --forzar", () => {
        const motivo = motivoParaNoVaciar({ ...VACIO, pedido: 2, log: 5 }, false);

        expect(motivo).not.toBeNull();
        expect(motivo).toContain("pedido=2");
        expect(motivo).toContain("log=5");
        expect(motivo).not.toContain("pedidoDetalle");
        expect(motivo).toMatch(/--vaciar.*base nueva o de ensayo/i);
        expect(motivo).toContain("--forzar");
    });

    it("detecta también filas en pedidoDetalle o pedidoPlantillaAseo", () => {
        const motivoDetalle = motivoParaNoVaciar({ ...VACIO, pedidoDetalle: 3 }, false);
        expect(motivoDetalle).toContain("pedidoDetalle=3");

        const motivoPlantilla = motivoParaNoVaciar({ ...VACIO, pedidoPlantillaAseo: 1 }, false);
        expect(motivoPlantilla).toContain("pedidoPlantillaAseo=1");
    });

    it("permite vaciar cuando se pasa --forzar aunque existan datos propios", () => {
        expect(
            motivoParaNoVaciar({ pedido: 4, pedidoDetalle: 10, pedidoPlantillaAseo: 2, log: 9 }, true)
        ).toBeNull();
    });
});
