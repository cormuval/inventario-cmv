"use client";

import { Check, Laptop, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import type * as React from "react";

// components
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/shared/components/ui/dropdown-menu";

// utils
import { cn } from "@/shared/utils/cn";

const TEMAS = [
    { value: "light", label: "Claro", icon: Sun },
    { value: "dark", label: "Oscuro", icon: Moon },
    { value: "system", label: "Sistema", icon: Laptop }
] as const;

export function ThemeSelector({ dentroDeMenu = false }: { dentroDeMenu?: boolean }): React.ReactElement {
    const { theme, setTheme } = useTheme();
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    if (dentroDeMenu) {
        return (
            <DropdownMenuRadioGroup value={mounted ? theme : undefined} onValueChange={setTheme} className="grid grid-cols-3 gap-1">
                {TEMAS.map(({ value, label, icon: Icon }) => (
                    <DropdownMenuRadioItem key={value} value={value} aria-label={label}>
                        <Icon className="h-4 w-4" />
                        <span>{label}</span>
                    </DropdownMenuRadioItem>
                ))}
            </DropdownMenuRadioGroup>
        );
    }

    return (
        <div className="grid grid-cols-3 gap-1" aria-label="Seleccionar tema">
            {TEMAS.map(({ value, label, icon: Icon }) => {
                const selected = mounted && theme === value;

                return (
                    <button
                        key={value}
                        type="button"
                        onClick={() => setTheme(value)}
                        className={cn(
                            "relative flex flex-col items-center gap-1 rounded-md px-2 py-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                            selected && "bg-accent text-accent-foreground"
                        )}
                        aria-pressed={selected}
                        aria-label={label}
                    >
                        <Icon className="h-4 w-4" />
                        <span>{label}</span>
                        {selected ? (
                            <span className="absolute right-1 top-1">
                                <Check className="h-3 w-3" aria-hidden="true" />
                                <span className="sr-only">Tema seleccionado</span>
                            </span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
}
