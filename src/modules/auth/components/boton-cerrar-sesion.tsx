"use client";

import { LogOut } from "lucide-react";
import type * as React from "react";
import { useFormStatus } from "react-dom";

// components
import { Button } from "@/shared/components/ui/button";

// utils
import { publicarCierreSesionManual } from "@/modules/auth/utils/sincronizacion";

export function BotonCerrarSesion(): React.ReactElement {
    const { pending } = useFormStatus();

    return (
        <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={publicarCierreSesionManual}
        >
            <LogOut className="h-4 w-4" />
            {pending ? "Saliendo..." : "Cerrar sesion"}
        </Button>
    );
}
