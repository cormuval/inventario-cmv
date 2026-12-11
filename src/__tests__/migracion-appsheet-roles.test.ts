import { describe, expect, it, vi } from "vitest";

// prisma
import { ROLES_CATALOGO } from "../../prisma/roles";

// migracion
import { asegurarRoles } from "../../prisma/scripts/migracion-appsheet/migrar";
import { ROLES_DESTINO } from "../../prisma/scripts/migracion-appsheet/tipos";

describe("catálogo de roles y asegurarRoles", () => {
    it("ROLES_CATALOGO define R01-R08 con sus descripciones y ROLES_DESTINO deriva de él", () => {
        expect(ROLES_CATALOGO).toEqual([
            { id: "R01", descripcion: "Administrador" },
            { id: "R02", descripcion: "Encargado Centro" },
            { id: "R03", descripcion: "Encargado Bodega" },
            { id: "R06", descripcion: "Operador Entrada" },
            { id: "R07", descripcion: "Operador Salida" },
            { id: "R08", descripcion: "Visualizador Global Droguería" }
        ]);
        expect(ROLES_DESTINO).toEqual(ROLES_CATALOGO.map((rol) => rol.id));
    });

    it("asegurarRoles hace upsert por id actualizando la descripción para todo ROLES_CATALOGO", async () => {
        const upsert = vi.fn().mockResolvedValue(undefined);
        const destino = { rol: { upsert } };

        await asegurarRoles(destino);

        expect(upsert).toHaveBeenCalledTimes(ROLES_CATALOGO.length);
        for (const [indice, rol] of ROLES_CATALOGO.entries()) {
            expect(upsert).toHaveBeenNthCalledWith(indice + 1, {
                where: { id: rol.id },
                update: { descripcion: rol.descripcion },
                create: { id: rol.id, descripcion: rol.descripcion }
            });
        }
    });
});
