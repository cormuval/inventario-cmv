// Catálogo oficial de roles del sistema (compartido entre seed y migración).

export interface RolCatalogo {
    id: string;
    descripcion: string;
}

export const ROLES_CATALOGO: readonly RolCatalogo[] = [
    { id: "R01", descripcion: "Administrador" },
    { id: "R02", descripcion: "Encargado Centro" },
    { id: "R03", descripcion: "Encargado Bodega" },
    { id: "R06", descripcion: "Operador Entrada" },
    { id: "R07", descripcion: "Operador Salida" },
    { id: "R08", descripcion: "Visualizador Global Droguería" }
];
