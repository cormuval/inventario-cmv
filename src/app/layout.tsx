import type { Metadata } from "next";
import type * as React from "react";
import type { ReactNode } from "react";

// components
import { ThemeProvider } from "@/shared/components/theme/theme-provider";
import { ThemeToaster } from "@/shared/components/theme/theme-toaster";

import "./globals.css";

export const metadata: Metadata = {
    title: "Inventario APS",
    description: "Gestion local de stock, entradas, salidas y reportes"
};

export default function RootLayout({ children }: { children: ReactNode }): React.ReactElement {
    return (
        <html lang="es" suppressHydrationWarning>
            <body>
                <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
                    {children}
                    <ThemeToaster />
                </ThemeProvider>
            </body>
        </html>
    );
}
